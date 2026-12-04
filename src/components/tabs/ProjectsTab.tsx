'use client';

import Link from 'next/link';
import { createPortal } from 'react-dom';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchProjects } from '@/lib/api';
import type { Formatter } from '@/lib/format';
import { clampWords, fmtMonthYear, fmtProjectDate, htmlToText, stripHtml } from '@/lib/text';
import type { Project, ProjectTask, ProjectsResponse } from '@/lib/types';

const PAGE = 25;
const UNSPECIFIED = 'unspecified';

// Consistent colour per domain; unknown domains fall back to muted.
// Colours live in globals.css (--dom-*) so light mode gets contrast-safe values.
const domainColor = (k: string) => `var(--dom-${k}, var(--tm))`;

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
  dueMs: number;
  taskCount: number;
  haystack: string;
};

const CLOSED_STATUSES = new Set(['done', 'cancelled', 'canceled']);

type View = 'open' | 'backlog' | 'closed';
const VIEWS: { id: View; label: string }[] = [
  { id: 'open', label: 'Open' },
  { id: 'backlog', label: 'Backlog' },
  { id: 'closed', label: 'Closed' },
];

type SortKey = 'newest' | 'oldest' | 'due' | 'name';
const SORTS: { id: SortKey; label: string }[] = [
  { id: 'newest', label: 'Recently added' },
  { id: 'oldest', label: 'Oldest first' },
  { id: 'due', label: 'Due soonest' },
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
const domainLabel = (key: string) => (key === UNSPECIFIED ? 'No domain' : key.charAt(0).toUpperCase() + key.slice(1));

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
      dueMs: ms(p.dueDate),
      haystack: [p.name, desc, p.domain, ...preparedTasks.map((t) => t.title)].join(' ').toLowerCase(),
      taskCount: preparedTasks.length,
      // Shown tasks drive the domain when there are any; otherwise fall back to the project's own domain.
      domainKeys: preparedTasks.length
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

/**
 * Drawer trace row: "Traces from" bubble on the left, "Leads to" bubble pinned right.
 * Gaps are dashed bubbles with a "+" badge. Money isn't in the list data yet, so "Leads to"
 * is an honest gap here (never an invented figure).
 */
function TraceBubble({
  label,
  value,
  icon,
  href,
  gap,
  title,
  aria,
  right,
}: {
  label: string;
  value: string;
  icon: string;
  href?: string;
  gap?: boolean;
  title?: string;
  aria?: string;
  right?: boolean;
}) {
  const cls = `pj-bub${gap ? ' gap' : ''}${right ? ' right' : ''}`;
  const inner = (
    <>
      <span className="pj-bub-ic" aria-hidden="true">
        {icon}
      </span>
      <span className="pj-bub-txt">
        <span className="pj-bub-lbl">{label}</span>
        <span className="pj-bub-val">{value}</span>
      </span>
    </>
  );
  if (!href) return <span className={cls}>{inner}</span>;
  const external = href.startsWith('/contribute');
  return external ? (
    <a className={cls} href={href} title={title} aria-label={aria}>
      {inner}
    </a>
  ) : (
    <Link className={cls} href={href} title={title} aria-label={aria}>
      {inner}
    </Link>
  );
}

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

const STATUS_STEPS = ['Backlog', 'To Do', 'In Progress', 'Done'];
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
}: {
  list: PreparedProject[];
  index: number;
  onClose: () => void;
  onStep: (d: number) => void;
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
      if (e.key === 'Escape') requestClose();
      else if (e.key === 'ArrowLeft' && index > 0) onStep(-1);
      else if (e.key === 'ArrowRight' && index < list.length - 1) onStep(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [requestClose, onStep, index, list.length]);

  if (!p) return null;

  const c = p.counts;
  const due = fmtProjectDate(p.dueDate);
  const added = fmtMonthYear(p.createdAt);
  const projNo = p.projectNumber?.trim();
  const paras = p.desc ? htmlToText(p.description).split('\n').filter(Boolean) : [];
  const stepIdx = STATUS_STEPS.findIndex((s) => s.toLowerCase() === (p.status ?? '').trim().toLowerCase());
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
          <h3 className="pj-panel-title" style={{ marginBottom: 10 }}>
            {p.name || '(Untitled)'}
          </h3>
          <div className="pj-meta" style={{ marginTop: 0, marginBottom: 22 }}>
            {added ? <span>Added {added}</span> : null}
            {due ? <span>Due {due}</span> : null}
            {projNo ? <span>#{projNo}</span> : null}
            {domains.map((k) => (
              <DomainTag key={k} k={k} />
            ))}
          </div>

          {stepIdx >= 0 ? (
            <ol className="pj-steps" aria-label={`Status: ${p.status}`}>
              {STATUS_STEPS.map((s, i) => (
                <li
                  key={s}
                  className={i < stepIdx ? 'past' : i === stepIdx ? 'now' : ''}
                  aria-current={i === stepIdx ? 'step' : undefined}
                >
                  <i />
                  {s}
                </li>
              ))}
            </ol>
          ) : p.status ? (
            <div className="pj-mono" style={{ marginBottom: 22 }}>
              {p.status}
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

export default function ProjectsTab({ orgId, fmt }: { orgId: string; fmt: Formatter }) {
  const [data, setData] = useState<ProjectsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [visible, setVisible] = useState(PAGE);
  const [domain, setDomain] = useState<string | null>(null);
  const [view, setView] = useState<View>('open');
  const [sort, setSort] = useState<SortKey>('newest');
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
    return [...m.entries()].sort((a, b) => Number(a[0] === UNSPECIFIED) - Number(b[0] === UNSPECIFIED));
  }, [base]);

  const filtered = useMemo(() => {
    // Missing dates always sink to the bottom, whichever direction is chosen.
    const cmpDate = (a: number, b: number, dir: 1 | -1) =>
      Number.isNaN(a) ? (Number.isNaN(b) ? 0 : 1) : Number.isNaN(b) ? -1 : (a - b) * dir;
    const sorter = (a: PreparedProject, b: PreparedProject) =>
      sort === 'newest'
        ? cmpDate(a.createdMs, b.createdMs, -1)
        : sort === 'oldest'
          ? cmpDate(a.createdMs, b.createdMs, 1)
          : sort === 'due'
            ? cmpDate(a.dueMs, b.dueMs, 1)
            : (a.name ?? '').localeCompare(b.name ?? '');
    const list = domain ? narrowToDomain(base, domain) : base;
    return [...list].sort(sorter);
  }, [base, domain, sort]);

  function narrowToDomain(base: PreparedProject[], domain: string) {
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
      <div className="pj-toolbar">
        <input
          className="items-search"
          type="search"
          placeholder="Search projects and tasks"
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
        <div className="pj-chips" role="group" aria-label="Filter by domain">
          <button
            className={'pj-chip' + (domain === null ? ' on' : '')}
            aria-pressed={domain === null}
            onClick={() => {
              setDomain(null);
              setVisible(PAGE);
            }}
          >
            All <span className="pj-chip-n">{base.length}</span>
          </button>
          {chips.map(([k, n]) => (
            <button
              key={k}
              className={'pj-chip' + (domain === k ? ' on' : '')}
              aria-pressed={domain === k}
              onClick={() => {
                setDomain(domain === k ? null : k);
                setVisible(PAGE);
              }}
            >
              {domainLabel(k)} <span className="pj-chip-n">{n}</span>
            </button>
          ))}
        </div>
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
          const dueStr = fmtProjectDate(p.dueDate);
          const addedStr = fmtMonthYear(p.createdAt);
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
                  <div className="pj-meta">
                    {addedStr ? <span>Added {addedStr}</span> : null}
                    {dueStr ? <span>Due {dueStr}</span> : null}
                    {projNo ? <span>#{projNo}</span> : null}
                    {p.domainKeys.filter((k) => k !== UNSPECIFIED).map((k) => (
                      <DomainTag key={k} k={k} />
                    ))}
                  </div>
                </div>
                {p.status ? <span className={'pj-status ' + statusClass(p.status)}>{p.status}</span> : null}
              </div>
              {p.desc ? <div className="proj-desc">{p.desc}</div> : null}
              {hasProgress ? (
                <div className="pj-prog">
                  <div className="proj-pl">
                    <span>
                      {c.total} {c.total === 1 ? 'task' : 'tasks'} · {c.done} done
                      {taskHits > 0 ? ` · matches ${taskHits} ${taskHits === 1 ? 'task' : 'tasks'}` : ''}
                    </span>
                    <span className="pj-chev" aria-hidden="true">
                      ›
                    </span>
                  </div>
                  <div className="proj-track">
                    <div
                      className="proj-fill"
                      style={{
                        width: `${Math.min(100, Math.round((c.done / c.total) * 100))}%`,
                      }}
                    />
                  </div>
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
        />
      ) : null}
    </>
  );
}
