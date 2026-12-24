'use client';

import Link from 'next/link';
import { createPortal } from 'react-dom';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchProjects } from '@/lib/api';
import type { Formatter } from '@/lib/format';
import { clampWords, fmtProjectDate, htmlToText, stripHtml } from '@/lib/text';
import type { Project, ProjectTask, ProjectsResponse } from '@/lib/types';
import Bidding, { useBiddingSummaries } from '../Bidding';
import Comments from '../Comments';
import FilterChips from '../FilterChips';
import PanelMetaRow, { PanelTag } from '../PanelMetaRow';
import { StartDate, awardedAmount } from '../ProjectFacts';
import TraceBubble from '../TraceBubble';

const PAGE = 25;
const UNSPECIFIED = 'unspecified';
/** Marks a chip key as a department, so it can never collide with a domain of the same name. */
const DEPT = 'dept:';

// Consistent colour per domain; unknown domains fall back to muted.
// Colours live in globals.css (--dom-*) so light mode gets contrast-safe values.
// Departments all share one colour.
const domainColor = (k: string) => (k.startsWith(DEPT) ? 'var(--dom-engineering)' : `var(--dom-${k}, var(--tm))`);

type PreparedTask = ProjectTask & {
  key: string;
  full: string;
  preview: string;
};
type PreparedProject = Project & {
  desc: string;
  preparedTasks: PreparedTask[];
  doneTasks: PreparedTask[];
  domainKeys: string[];
  closed: boolean;
  backlog: boolean;
  createdMs: number;
  startMs: number;
  taskCount: number;
  haystack: string;
};

const CLOSED_STATUSES = new Set(['done', 'cancelled', 'canceled']);

type View = 'open' | 'backlog' | 'closed';
const VIEWS: { id: View; label: string }[] = [
  { id: 'backlog', label: 'Backlog' },
  { id: 'open', label: 'Open' },
  { id: 'closed', label: 'Closed' },
];

type SortKey = 'start' | 'newest' | 'name';
const SORTS: { id: SortKey; label: string }[] = [
  { id: 'start', label: 'Start date' },
  { id: 'newest', label: 'Recently added' },
  { id: 'name', label: 'Name A–Z' },
];
const ms = (d: string | null | undefined) => {
  const t = d ? Date.parse(d) : NaN;
  return Number.isFinite(t) ? t : NaN;
};

// Active work first, then Backlog.
const STATUS_ORDER = ['in progress', 'to do', 'backlog', 'done', 'cancelled', 'canceled'];
const statusRank = (s: string | null | undefined) => {
  const i = STATUS_ORDER.indexOf((s ?? '').trim().toLowerCase());
  return i < 0 ? 2 : i;
};

// Done/Cancelled tasks are left for the project's own page; this list shows active work only.
const isFinished = (status: string | null | undefined) =>
  ['done', 'cancelled', 'canceled'].includes((status ?? '').trim().toLowerCase());

const taskDomainKey = (d: string | null | undefined) => (d ? d.trim().toLowerCase() : '') || UNSPECIFIED;
/** Department names are shown exactly as stored; domain names are capitalised. */
const domainLabel = (key: string, noneLabel = 'No domain') =>
  key.startsWith(DEPT) ? key.slice(DEPT.length) : key === UNSPECIFIED ? noneLabel : key.charAt(0).toUpperCase() + key.slice(1);

/** Parse descriptions once on load, not on every render. */
function prepare(projects: Project[]): PreparedProject[] {
  return projects.map((p) => {
    const desc = stripHtml(p.description);
    const allTasks: PreparedTask[] = (p.tasks ?? [])
      .map((t) => ({
        ...t,
        key: taskDomainKey(t.domain),
        full: htmlToText(t.description),
        preview: clampWords(stripHtml(t.description), 140),
      }))
      .sort((a, b) => statusRank(a.status) - statusRank(b.status));
    const preparedTasks = allTasks.filter((t) => !isFinished(t.status));
    const doneTasks = allTasks.filter((t) => isFinished(t.status));
    return {
      ...p,
      desc,
      preparedTasks,
      doneTasks,
      closed: CLOSED_STATUSES.has((p.status ?? '').trim().toLowerCase()),
      backlog: (p.status ?? '').trim().toLowerCase() === 'backlog',
      createdMs: ms(p.createdAt),
      startMs: ms(p.startDate),
      haystack: [p.name, desc, p.domain, p.departmentName, ...preparedTasks.map((t) => t.title)].join(' ').toLowerCase(),
      taskCount: preparedTasks.length,
      // A department replaces the domains at project level. Otherwise shown tasks drive the domain
      // when there are any, falling back to the project's own domain.
      domainKeys: p.departmentName
        ? [DEPT + p.departmentName]
        : preparedTasks.length
        ? [...new Set(preparedTasks.map((t) => t.key))]
        : p.domain && p.domain.trim()
          ? [taskDomainKey(p.domain)]
          : [UNSPECIFIED],
    };
  });
}

const statusClass = (s: string) => {
  const k = s.trim().toLowerCase();
  return k === 'in progress'
    ? 'prog'
    : k === 'done'
      ? 'done'
      : k === 'cancelled' || k === 'canceled'
        ? 'off'
        : k === 'backlog'
          ? 'back'
          : 'todo';
};

function DomainTag({ k }: { k: string }) {
  return (
    <span className="pj-dom" style={{ color: domainColor(k) }}>
      {domainLabel(k)}
    </span>
  );
}

/** The label for the authorizing Item: number, else a trimmed subject, else null when none is linked. */
function itemLabel(p: Project): string | null {
  const num = p.itemNumber?.trim();
  const subj = p.itemSubject?.trim();
  return num || (subj ? clampWords(subj, 40) : p.itemId ? 'linked item' : null);
}

/** Drawer trace row: "Traces from" on the left, "Leads to" pinned right (see TraceBubble). Money isn't in
 *  the list data yet, so "Leads to" is an honest gap here (never an invented figure). */
function TraceRow({ p }: { p: Project }) {
  const label = itemLabel(p);
  const subj = p.itemSubject?.trim();
  const name = p.name || 'this project';
  return (
    <div className="pj-trace">
      {label ? (
        <TraceBubble
          label="Traces from"
          value={label}
          icon="◆"
          href={p.itemId ? `/item/${encodeURIComponent(p.itemId)}` : undefined}
          title={subj || undefined}
        />
      ) : (
        <TraceBubble
          gap
          label="Traces from"
          value="Link decision"
          icon="+"
          href="/contribute"
          title="No decision linked yet. Help link one."
          aria={`Link a decision to ${name}`}
        />
      )}
      <TraceBubble
        gap
        right
        label="Leads to"
        value="Link payment"
        icon="+"
        href="/contribute"
        title="No payment traced to this project yet. Help link one."
        aria={`Link a payment to ${name}`}
      />
    </div>
  );
}

const TASKS_SHOWN = 5;

/** One task inside the project drawer: a row that expands in place (no second panel). */
function TaskItem({ t, open, onToggle }: { t: PreparedTask; open: boolean; onToggle: () => void }) {
  const assigned = t.assigneeId != null;
  const rep = Number(t.reputationReward);
  const due = fmtProjectDate(t.dueDate);
  const paras = t.full ? t.full.split('\n').filter(Boolean) : [];
  return (
    <div className={'pj-trow' + (open ? ' open' : '')}>
      <button className="pj-trow-btn" aria-expanded={open} onClick={onToggle}>
        <div className="pj-task-top">
          <div className="pj-task-title">{t.title || '(Untitled task)'}</div>
          <span className="pj-caret">{open ? '▾' : '▸'}</span>
        </div>
        <div className="pj-task-meta">
          {t.key !== UNSPECIFIED ? <DomainTag k={t.key} /> : null}
          {t.status ? <span>{t.status}</span> : null}
          <span className={assigned ? 'pj-assign-on' : 'pj-assign-off'}>{assigned ? 'Assigned' : 'Unassigned'}</span>
        </div>
      </button>
      {open ? (
        <div className="pj-trow-body">
          {paras.length ? (
            paras.map((x, i) => (
              <p className="pj-task-full" key={i}>
                {x}
              </p>
            ))
          ) : (
            <p className="pj-task-full pj-empty">No description yet.</p>
          )}
          <div className="pj-trow-facts">
            {due ? <span>Due {due}</span> : null}
            {Number.isFinite(rep) && rep > 0 ? <span>Reputation +{rep}</span> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Project detail: a right-hand panel on wide screens, a bottom sheet on phones (CSS switches).
 * Child tasks are rows that expand in place. Prev/next step through the projects in the list.
 */
function ProjectPanel({
  list,
  index,
  onClose,
  onStep,
  isCommunity,
}: {
  list: PreparedProject[];
  index: number;
  onClose: () => void;
  onStep: (d: number) => void;
  /** Community-layout org (POD group or DD Government). Only these show who created a project. */
  isCommunity: boolean;
}) {
  const [closing, setClosing] = useState(false);
  const requestClose = useCallback(() => {
    if (closing) return;
    setClosing(true);
    window.setTimeout(onClose, 220);
  }, [closing, onClose]);

  const p = list[index];
  const [openTask, setOpenTask] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [showTasks, setShowTasks] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  // Same behaviour as the suggestion panel: native share sheet on touch devices, copy on desktop.
  const [shareState, setShareState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const shareTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(shareTimer.current), []);
  const shareProject = async (projectId: string, title: string) => {
    const url = `${window.location.origin}/project/${encodeURIComponent(projectId)}`;
    const data = { title, text: title, url };
    const touchFirst = window.matchMedia('(pointer: coarse)').matches;
    if (touchFirst && typeof navigator.share === 'function' && (!navigator.canShare || navigator.canShare(data))) {
      try {
        await navigator.share(data);
        return;
      } catch (e) {
        if ((e as DOMException)?.name === 'AbortError') return;
      }
    }
    let next: 'copied' | 'failed' = 'copied';
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      next = 'failed';
    }
    setShareState(next);
    window.clearTimeout(shareTimer.current);
    shareTimer.current = window.setTimeout(() => setShareState('idle'), 2000);
  };

  // A different project: collapse everything and scroll back to the top.
  useEffect(() => {
    setOpenTask(null);
    setShowAll(false);
    setShowDone(false);
    setShowTasks(false);
    setShareState('idle');
    bodyRef.current?.scrollTo?.({ top: 0 });
  }, [p?.projectId, index]);

  useEffect(() => {
    const prevFocus = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    return () => {
      document.body.style.overflow = prevOverflow;
      prevFocus?.focus?.();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Arrows and Escape belong to the comment box while typing in it.
      if (e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Escape') requestClose();
      else if (e.key === 'ArrowLeft' && index > 0) onStep(-1);
      else if (e.key === 'ArrowRight' && index < list.length - 1) onStep(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [requestClose, onStep, index, list.length]);

  if (!p) return null;

  const c = p.counts;
  const awarded = isCommunity ? null : awardedAmount(p.financialReward, p.currency);
  const projNo = p.projectNumber?.trim();
  const paras = p.desc ? htmlToText(p.description).split('\n').filter(Boolean) : [];
  const domains = p.domainKeys.filter((k) => k !== UNSPECIFIED);
  const shownTasks = showAll ? p.preparedTasks : p.preparedTasks.slice(0, TASKS_SHOWN);
  const hiddenCount = p.preparedTasks.length - shownTasks.length;

  // Portal to <body>: an ancestor with a transform would otherwise anchor position:fixed to itself.
  // The org accent lives on an ancestor ([data-org-type]), so carry it across to the portal.
  const orgType = document.querySelector('[data-org-type]')?.getAttribute('data-org-type') ?? undefined;
  return createPortal(
    <div data-org-type={orgType} style={{ display: 'contents' }}>
      <div className={'pj-scrim' + (closing ? ' out' : '')} onClick={requestClose} />
      <div
        className={'pj-panel' + (closing ? ' out' : '')}
        role="dialog"
        aria-modal="true"
        aria-label={p.name || 'Project detail'}
      >
        <div className="pj-panel-grab" aria-hidden="true">
          <span />
        </div>
        <div className="pj-panel-head">
          <div className="pj-panel-crumb">
            <span>Project</span>
          </div>
          {list.length > 1 ? (
            <div className="pj-panel-nav">
              <button aria-label="Previous project" disabled={index === 0} onClick={() => onStep(-1)}>
                ‹
              </button>
              <span>
                {index + 1}/{list.length}
              </span>
              <button aria-label="Next project" disabled={index === list.length - 1} onClick={() => onStep(1)}>
                ›
              </button>
            </div>
          ) : null}
          <button ref={closeRef} className="pj-panel-x" aria-label="Close" onClick={requestClose}>
            ×
          </button>
        </div>

        <div className="pj-panel-body" ref={bodyRef}>
          <h3 className="pj-panel-title" style={{ marginBottom: 12 }}>
            {p.name || '(Untitled)'}
          </h3>
          <PanelMetaRow
            person={isCommunity && p.author ? { name: p.author } : null}
            date={p.startDate ? <StartDate date={p.startDate} /> : null}
            status={p.status}
            statusClass={p.status ? statusClass(p.status) : undefined}
            number={projNo ? `#${projNo}` : null}
          >
            {domains.map((k) => (
              <PanelTag key={k} color={domainColor(k)}>
                {domainLabel(k)}
              </PanelTag>
            ))}
          </PanelMetaRow>

          {awarded ? (
            <div className="pj-panel-award">
              <div className="pj-award-amt">{awarded.full}</div>
              <div className="pj-award-lbl">Awarded amount</div>
            </div>
          ) : null}

          <div className="pj-lbl" style={{ marginBottom: 10 }}>
            Description
          </div>
          {paras.length ? (
            paras.map((x, i) => (
              <p className="pj-para" key={i}>
                {x}
              </p>
            ))
          ) : (
            <p className="pj-para pj-empty">No description yet.</p>
          )}

          {p.projectId ? <Bidding key={p.projectId} projectId={p.projectId} labelClass="pj-lbl" labelStyle={{ marginBottom: 10 }} compact /> : null}

          {(() => {
            const hasTasks = p.preparedTasks.length > 0 || p.doneTasks.length > 0;
            const total = c && c.total > 0 ? c.total : p.preparedTasks.length + p.doneTasks.length;
            if (!total) return null;
            return (
              <div style={{ margin: '4px 0 24px' }}>
                <div className="proj-pl">
                  <span>
                    {c && c.total > 0
                      ? `${c.done} of ${c.total} ${c.total === 1 ? 'task' : 'tasks'} done`
                      : `${total} ${total === 1 ? 'task' : 'tasks'}`}
                  </span>
                  {hasTasks ? (
                    <button
                      className="pj-linkbtn"
                      aria-expanded={showTasks}
                      onClick={() => setShowTasks((v) => !v)}
                    >
                      {showTasks ? 'Hide tasks ▴' : 'Show tasks ▾'}
                    </button>
                  ) : null}
                </div>
                {c && c.total > 0 ? (
                  <div className="proj-track">
                    <div
                      className="proj-fill"
                      style={{ width: `${Math.min(100, Math.round((c.done / c.total) * 100))}%` }}
                    />
                  </div>
                ) : null}
                {hasTasks && showTasks ? (
                  <div className="pj-trows" style={{ marginTop: 14 }}>
                    {shownTasks.map((t, j) => {
                      const id = t.taskId || `a${j}`;
                      return (
                        <TaskItem key={id} t={t} open={openTask === id} onToggle={() => setOpenTask((o) => (o === id ? null : id))} />
                      );
                    })}
                    {hiddenCount > 0 ? (
                      <button className="pj-linkbtn" onClick={() => setShowAll(true)}>
                        Show {hiddenCount} more {hiddenCount === 1 ? 'task' : 'tasks'} ▾
                      </button>
                    ) : null}
                    {showDone
                      ? p.doneTasks.map((t, j) => {
                          const id = t.taskId || `d${j}`;
                          return (
                            <TaskItem key={id} t={t} open={openTask === id} onToggle={() => setOpenTask((o) => (o === id ? null : id))} />
                          );
                        })
                      : null}
                    {p.doneTasks.length > 0 ? (
                      <button className="pj-linkbtn" aria-pressed={showDone} onClick={() => setShowDone((v) => !v)}>
                        {showDone ? 'Hide' : 'Show'} done ({p.doneTasks.length})
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })()}

          <TraceRow p={p} />

          {p.projectId ? <Comments key={p.projectId} target="project" targetId={p.projectId} /> : null}
        </div>

        {p.projectId ? (
          <div className="pj-panel-foot sugg-panel-foot">
            <span />
            <div className="sugg-foot-actions">
              <button
                type="button"
                className="sugg-corteza-link sugg-share"
                aria-label="Share this project"
                aria-live="polite"
                onClick={() => shareProject(p.projectId!, p.name || 'Project')}
              >
                {shareState === 'idle' ? (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7" />
                    <path d="M16 6l-4-4-4 4" />
                    <path d="M12 2v13" />
                  </svg>
                ) : null}
                <span className={shareState === 'idle' ? 'sugg-share-label' : undefined}>
                  {shareState === 'copied' ? 'Link copied ✓' : shareState === 'failed' ? 'Copy failed' : 'Share'}
                </span>
              </button>
              <Link
                className="sugg-corteza-link"
                href={`/project/${encodeURIComponent(p.projectId)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                View project ↗
              </Link>
            </div>
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

export default function ProjectsTab({ orgId, fmt, isCommunity = false }: { orgId: string; fmt: Formatter; isCommunity?: boolean }) {
  const bidSummaries = useBiddingSummaries();
  const [data, setData] = useState<ProjectsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [visible, setVisible] = useState(PAGE);
  const [domain, setDomain] = useState<string | null>(null);
  const [view, setView] = useState<View>('open');
  const [sort, setSort] = useState<SortKey>('start');
  const [query, setQuery] = useState('');
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const closePanel = useCallback(() => setOpenIdx(null), []);

  useEffect(() => {
    let alive = true;
    fetchProjects(orgId)
      .then((d) => {
        if (alive) setData(d);
      })
      .catch((e: Error) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [orgId]);

  const projects = useMemo(() => (data ? prepare(data.projects) : null), [data]);

  const tabCounts = useMemo(() => {
    const all = projects ?? [];
    const closed = all.filter((p) => p.closed).length;
    const backlog = all.filter((p) => p.backlog).length;
    return { open: all.length - closed - backlog, backlog, closed };
  }, [projects]);

  // Projects in the active tab that match the search; chips count these.
  const base = useMemo(() => {
    const q = query.trim().toLowerCase();
    const inView = (p: PreparedProject) =>
      view === 'closed' ? p.closed : view === 'backlog' ? p.backlog : !p.closed && !p.backlog;
    return (projects ?? []).filter((p) => inView(p) && (!q || p.haystack.includes(q)));
  }, [projects, view, query]);

  const chips = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of base) for (const k of new Set(p.domainKeys)) m.set(k, (m.get(k) ?? 0) + 1);
    // Most projects first; "No department" / "No domain" always last.
    return [...m.entries()].sort(
      (a, b) =>
        Number(a[0] === UNSPECIFIED) - Number(b[0] === UNSPECIFIED) || b[1] - a[1] || domainLabel(a[0]).localeCompare(domainLabel(b[0])),
    );
  }, [base]);
  const filterChips = useMemo(
    () => chips.map(([key, count]) => ({ key, count, label: domainLabel(key, isCommunity ? 'No domain' : 'No department') })),
    [chips, isCommunity],
  );

  const filtered = useMemo(() => {
    // Missing dates always sink to the bottom, whichever direction is chosen.
    const cmpDate = (a: number, b: number, dir: 1 | -1) =>
      Number.isNaN(a) ? (Number.isNaN(b) ? 0 : 1) : Number.isNaN(b) ? -1 : (a - b) * dir;
    // Projects without a start date follow the dated ones, most recently added first.
    const sorter = (a: PreparedProject, b: PreparedProject) =>
      sort === 'start'
        ? cmpDate(a.startMs, b.startMs, -1) || cmpDate(a.createdMs, b.createdMs, -1)
        : sort === 'newest'
          ? cmpDate(a.createdMs, b.createdMs, -1)
          : (a.name ?? '').localeCompare(b.name ?? '');
    const list = domain ? narrowToDomain(base, domain) : base;
    return [...list].sort(sorter);
  }, [base, domain, sort]);

  function narrowToDomain(base: PreparedProject[], domain: string) {
    // A department is a property of the whole project, so its tasks stay as they are.
    if (domain.startsWith(DEPT)) return base.filter((p) => p.domainKeys.includes(domain));
    return base
      .filter((p) => p.domainKeys.includes(domain))
      .map((p) => ({
        ...p,
        preparedTasks: p.preparedTasks.filter((t) => t.key === domain),
      }))
      .filter((p) => p.preparedTasks.length > 0 || p.taskCount === 0);
  }

  if (error) {
    return (
      <>
        <div className="items-state">
          <span className="items-state-err">⚠ Failed to load projects</span>
          <span className="items-state-sub">{error}</span>
        </div>
      </>
    );
  }

  if (!projects || !data) {
    return (
      <>
        <div className="items-state">Loading projects…</div>
      </>
    );
  }

  if (projects.length === 0) {
    return (
      <>
        <div className="items-state">
          No projects on record yet.
          <br />
          <a href="/contribute" className="items-state-link">
            Contribute Data →
          </a>
        </div>
      </>
    );
  }

  const total = data.total ?? projects.length;
  const available = Number(data.totalAvailable);
  const partial = Number.isFinite(available) && available > total;
  const shown = filtered.slice(0, visible);
  const remaining = filtered.length - visible;

  return (
    <>
      <div className="pj-tabs" role="tablist">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            role="tab"
            aria-selected={view === v.id}
            className={'pj-tab' + (view === v.id ? ' on' : '')}
            onClick={() => {
              setView(v.id);
              setDomain(null);
              setVisible(PAGE);
            }}
          >
            {v.label} <span className="pj-chip-n">{tabCounts[v.id]}</span>
          </button>
        ))}
      </div>
      <div className="pj-toolbar pj-toolbar-projects">
        <input
          className="items-search"
          type="search"
          placeholder="Search projects"
          aria-label="Search projects and tasks"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setVisible(PAGE);
          }}
        />
        <label className="pj-sort">
          <span>Sort</span>
          <select
            value={sort}
            aria-label="Sort projects"
            onChange={(e) => {
              setSort(e.target.value as SortKey);
              setVisible(PAGE);
            }}
          >
            {SORTS.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {chips.length > 0 ? (
        <FilterChips
          label={isCommunity ? 'Filter by domain' : 'Filter by department or domain'}
          total={base.length}
          chips={filterChips}
          selected={domain}
          onSelect={(k) => {
            setDomain(k);
            setVisible(PAGE);
          }}
        />
      ) : null}
      {partial ? (
        <div className="pj-note">
          Showing {total} of {available} projects
        </div>
      ) : null}
      <div id="projects-list">
        {shown.length === 0 ? (
          <div className="items-state">
            {query.trim() || domain ? 'No projects match those filters.' : `No ${view} projects.`}
          </div>
        ) : null}
        {shown.map((p, i) => {
          const awarded = isCommunity ? null : awardedAmount(p.financialReward, p.currency);
          const tags = p.domainKeys.filter((k) => k !== UNSPECIFIED);
          const bids = p.projectId ? bidSummaries[p.projectId]?.bidCount : undefined;
          const projNo = p.projectNumber?.trim();
          const c = p.counts;
          const hasProgress = !!c && c.total > 0;
          const q = query.trim().toLowerCase();
          const taskHits = q ? p.preparedTasks.filter((t) => (t.title ?? '').toLowerCase().includes(q)).length : 0;
          const fullHref = p.projectId ? `/project/${encodeURIComponent(p.projectId)}` : null;
          return (
            <div
              className="proj-card pj-card-open"
              key={p.projectId || i}
              // With a title link the link is the tab stop; without one the card itself is focusable.
              tabIndex={fullHref ? undefined : 0}
              onKeyDown={(e) => {
                if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  setOpenIdx(i);
                }
              }}
              onClick={(e) => {
                // Links inside the card (title, authorizing item) handle their own clicks.
                if ((e.target as HTMLElement).closest('a')) return;
                if ((e.metaKey || e.ctrlKey) && fullHref) {
                  window.open(fullHref, '_blank');
                  return;
                }
                setOpenIdx(i);
              }}
            >
              <div className="proj-hd">
                <div>
                  {fullHref ? (
                    <Link
                      className="proj-name"
                      href={fullHref}
                      style={{ textDecoration: 'none', color: 'inherit' }}
                      onClick={(e) => {
                        // Plain click opens the drawer; Ctrl/Cmd/Shift/middle click keeps the normal link.
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                        e.preventDefault();
                        setOpenIdx(i);
                      }}
                    >
                      {p.name || '(Untitled)'}
                    </Link>
                  ) : (
                    <span className="proj-name" style={{ color: 'inherit' }}>
                      {p.name || '(Untitled)'}
                    </span>
                  )}
                  {tags.length ? (
                    <div className="pj-meta pj-tags">
                      {tags.map((k) => (
                        <DomainTag key={k} k={k} />
                      ))}
                    </div>
                  ) : null}
                </div>
                {awarded ? (
                  <div className="pj-award">
                    <div className="pj-award-amt">{awarded.short}</div>
                    <div className="pj-award-lbl">Awarded</div>
                  </div>
                ) : null}
              </div>
              {p.desc ? <div className="proj-desc">{p.desc}</div> : null}
              <div className="pj-foot">
                {p.status ? <span className={'pj-status pj-foot-status ' + statusClass(p.status)}>{p.status}</span> : null}
                <StartDate date={p.startDate} />
                {bids ? (
                  <span className="pj-start">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
                      <circle cx="9" cy="7" r="4" />
                    </svg>
                    {bids} {bids === 1 ? 'bid' : 'bids'}
                  </span>
                ) : null}
                {projNo ? <span>#{projNo}</span> : null}
                {hasProgress ? (
                  <span className="pj-foot-tasks">
                    {c.total} {c.total === 1 ? 'task' : 'tasks'} · {c.done} done
                    {taskHits > 0 ? ` · matches ${taskHits} ${taskHits === 1 ? 'task' : 'tasks'}` : ''}
                  </span>
                ) : null}
              </div>
              {hasProgress ? (
                <div className="proj-track">
                  <div
                    className="proj-fill"
                    style={{
                      width: `${Math.min(100, Math.round((c.done / c.total) * 100))}%`,
                    }}
                  />
                </div>
              ) : null}
            </div>
          );
        })}
        {remaining > 0 ? (
          <div style={{ textAlign: 'center', marginTop: '16px' }}>
            <button className="cs-btn" onClick={() => setVisible((v) => v + PAGE)}>
              Load more ({remaining} remaining)
            </button>
          </div>
        ) : null}
      </div>
      {openIdx !== null ? (
        <ProjectPanel
          list={filtered}
          index={openIdx}
          onClose={closePanel}
          onStep={(d) => setOpenIdx((i) => (i === null ? i : i + d))}
          isCommunity={isCommunity}
        />
      ) : null}
    </>
  );
}
