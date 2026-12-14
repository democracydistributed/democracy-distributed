'use client';

import Link from 'next/link';
import { createPortal } from 'react-dom';
import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchItemPanel } from '@/lib/api';
import { clampWords, fmtItemDate, htmlToText } from '@/lib/text';
import type { Item, ItemRecordData } from '@/lib/types';
import PanelMetaRow, { PanelTag } from './PanelMetaRow';
import Comments from './Comments';
import ProposalDescription from './ProposalDescription';
import TraceBubble from './TraceBubble';

/** Short, friendly label for a proposal's status: Pending/Upcoming reads as "Open". */
export const itemStatusLabel = (status: string) => (status.trim().toLowerCase() === 'pending/upcoming' ? 'Open' : status.trim());

/** Statuses still waiting for a decision (IM-17). The list's Open tab and the pill colours use them. */
export const OPEN_STATUSES = ['pending/upcoming', 'received', 'referred', 'deferred'];

/** The status pill's colour (the Projects tab's pill classes), in the list and the panel. */
export const itemStatusClass = (status: string) => {
  const k = status.trim().toLowerCase();
  if (k === 'deferred') return 'back';
  if (OPEN_STATUSES.includes(k)) return 'prog';
  if (k === 'adopted' || k === 'adopted as amended') return 'done';
  if (k === 'lost' || k === 'withdrawn') return 'off';
  return 'todo';
};

/** A trace bubble's short value, kept about as long as the project panel's ("IM-17",
 *  "Link payment") so the pills are the same size: the kind of link, or how many there are.
 *  The linked record's name is in the bubble's tooltip and label. */
/** Proposal records already loaded in this visit, by proposal ID. Kept outside the panel, so
 *  closing it and opening the same proposal again shows it at once with no loading. Capped so a
 *  long visit doesn't keep every proposal; the oldest is dropped first. */
const panelCache = new Map<string, { record: ItemRecordData; html: string }>();
const PANEL_CACHE_MAX = 100;
function remember(itemId: string, entry: { record: ItemRecordData; html: string }) {
  panelCache.delete(itemId);
  panelCache.set(itemId, entry);
  if (panelCache.size > PANEL_CACHE_MAX) panelCache.delete(panelCache.keys().next().value as string);
}

/** Grey bars that pulse where the description will be, while it loads. */
function DescriptionSkeleton() {
  return (
    <div className="pj-skel" aria-busy="true" aria-label="Loading description">
      <span style={{ width: '92%' }} />
      <span style={{ width: '100%' }} />
      <span style={{ width: '84%' }} />
      <span style={{ width: '96%' }} />
      <span style={{ width: '58%' }} />
    </div>
  );
}

const countOf = (n: number, one: string, many: string) => (n > 1 ? `${n} ${many}` : one);

type Detail = { state: 'loading' } | { state: 'error' } | { state: 'ok'; data: ItemRecordData; html: string };

/**
 * The trace row, laid out like the project panel's: "Traces from" on the left (the suggestions
 * behind the proposal, else the vote that decided it), "Leads to" pinned right (its projects,
 * else the rule it authorized, else its payments). Gaps are dashed "+" bubbles that lead to
 * /contribute, never invented links. A side with several links shows how many and opens the
 * first; the full proposal page lists them all.
 */
function ProposalTraceRow({ detail, orgId, name, isCommunity }: { detail: Detail; orgId: string; name: string; isCommunity: boolean }) {
  if (detail.state === 'loading') {
    return (
      <div className="pj-trace" aria-busy="true">
        <TraceBubble gap label="Traces from" value="Loading…" icon="…" />
        <TraceBubble gap right label="Leads to" value="Loading…" icon="…" />
      </div>
    );
  }
  if (detail.state === 'error') {
    return <p className="pj-para pj-empty">Couldn&apos;t load what this {isCommunity ? 'proposal' : 'decision'} traces from and leads to. The full page may have it.</p>;
  }

  const d = detail.data;
  const orgHref = orgId ? `/org/${encodeURIComponent(orgId)}` : null;

  // Traces from: the suggestions first (the gateway resolves the first one's subject), then the vote.
  const sugIds = d.suggestionIds?.length ? d.suggestionIds : d.suggestion?.suggestionId ? [d.suggestion.suggestionId] : [];
  const sugCount = Math.max(sugIds.length, d.suggestion?.count ?? 0);
  const firstSugId = d.suggestion?.suggestionId || sugIds[0];
  const sugSubject = d.suggestion?.subject?.trim() || 'Suggestion';
  const vote = d.vote;
  const voteText = vote
    ? [vote.outcome, vote.yes != null || vote.no != null ? `${vote.yes ?? 0}–${vote.no ?? 0}` : ''].filter(Boolean).join(' · ') || 'Vote'
    : '';

  let from: React.ReactNode;
  if (sugCount > 0) {
    from = (
      <TraceBubble
        label="Traces from"
        value={countOf(sugCount, 'Suggestion', 'suggestions')}
        icon="◆"
        href={orgHref && firstSugId ? `${orgHref}?tab=suggestions&suggestion=${encodeURIComponent(firstSugId)}` : undefined}
        title={sugCount > 1 ? `${sugSubject} (and ${sugCount - 1} more)` : sugSubject}
        aria={`Traces from suggestion: ${sugSubject}`}
      />
    );
  } else if (vote) {
    from = <TraceBubble label="Traces from" value={clampWords(vote.outcome?.trim() || 'Vote', 14)} icon="✓" title={`Vote: ${voteText}`} />;
  } else {
    from = (
      <TraceBubble
        gap
        label="Traces from"
        value="Link suggestion"
        icon="+"
        href="/contribute"
        title="No suggestion linked yet. Help link one."
        aria={`Link a suggestion to ${name}`}
      />
    );
  }

  // Leads to: its projects first, then the rule it authorized, then its payments.
  const projects = (d.projects ?? []).filter((p) => p.projectId || p.name);
  const payments = (d.transactions ?? []).filter((t) => t.transactionId || t.description);
  const rule = d.authorizedConstitution;
  let to: React.ReactNode;
  if (projects.length) {
    const p = projects[0];
    const pName = p.name?.trim() || 'Project';
    to = (
      <TraceBubble
        right
        label="Leads to"
        value={countOf(projects.length, 'Project', 'projects')}
        icon="▲"
        href={p.projectId ? `/project/${encodeURIComponent(p.projectId)}` : undefined}
        title={projects.length > 1 ? `${pName} (and ${projects.length - 1} more)` : pName}
        aria={`Leads to project: ${pName}`}
      />
    );
  } else if (rule) {
    const rName = rule.name?.trim() || 'Rule';
    to = (
      <TraceBubble
        right
        label="Leads to"
        value="Rule"
        icon="§"
        href={rule.id ? `/constitution/${encodeURIComponent(rule.id)}` : undefined}
        title={rName}
        aria={`Leads to rule: ${rName}`}
      />
    );
  } else if (payments.length) {
    const t = payments[0];
    const tName = t.description?.trim() || 'Payment';
    to = (
      <TraceBubble
        right
        label="Leads to"
        value={countOf(payments.length, 'Payment', 'payments')}
        icon="$"
        href={t.transactionId ? `/transaction/${encodeURIComponent(t.transactionId)}` : undefined}
        title={payments.length > 1 ? `${tName} (and ${payments.length - 1} more)` : tName}
        aria={`Leads to payment: ${tName}`}
      />
    );
  } else {
    to = (
      <TraceBubble
        gap
        right
        label="Leads to"
        value={isCommunity ? 'Link project' : 'Link record'}
        icon="+"
        href="/contribute"
        title={isCommunity ? 'No project linked yet. Help link one.' : 'Nothing linked yet. Help link this record.'}
        aria={`Link ${isCommunity ? 'a project' : 'a record'} to ${name}`}
      />
    );
  }

  return (
    <div className="pj-trace">
      {from}
      {to}
    </div>
  );
}

/**
 * Proposal (Decision) detail: a right-hand panel on wide screens, a bottom sheet on phones.
 * Same pattern and pj-* styles as the project and suggestion panels. Prev/next step through
 * the proposals in the order the list shows them. The full page (/item/<id>) stays as it is,
 * and the panel opens it in a new tab from the icon by the close button or the footer link.
 */
export default function ProposalPanel({
  orgId,
  isCommunity,
  list,
  index,
  onClose,
  onStep,
}: {
  orgId: string;
  isCommunity: boolean;
  list: Item[];
  index: number;
  onClose: () => void;
  onStep: (d: number) => void;
}) {
  const noun = isCommunity ? 'Proposal' : 'Decision';
  const [closing, setClosing] = useState(false);
  const requestClose = useCallback(() => {
    if (closing) return;
    setClosing(true);
    window.setTimeout(onClose, 220);
  }, [closing, onClose]);

  const it = list[index];
  const itemId = it?.itemId;
  const closeRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  // The list doesn't carry the trace links or the formatted description, so the record is
  // fetched each time a proposal is shown. A copy kept in panelCache is drawn at once while that
  // fetch runs, then replaced by the fresh copy if anything changed, so an edit made directly in
  // Corteza still shows up (caching is otherwise off in this app; see the docs' Caching page).
  const [fetched, setFetched] = useState<{ id: string; detail: Detail } | null>(null);
  const cached = itemId ? panelCache.get(itemId) : undefined;
  const mine = fetched && fetched.id === itemId ? fetched.detail : undefined;
  const detail: Detail = !itemId
    ? { state: 'error' }
    : mine?.state === 'ok'
      ? mine
      : cached
        ? { state: 'ok', data: cached.record, html: cached.html }
        : mine ?? { state: 'loading' };
  useEffect(() => {
    if (!itemId) return;
    let live = true;
    // What the panel is drawing right now. Taken before the fetch starts, not when it returns:
    // another fetch for the same proposal (React Strict Mode runs this effect twice in dev, and
    // flicking next/previous can too) may have filled panelCache in the meantime, and comparing
    // against that would call the result "unchanged" and skip the redraw, leaving the skeleton up.
    const onScreen = panelCache.get(itemId);
    fetchItemPanel(itemId)
      .then(({ record, descriptionHtml }) => {
        const prev = onScreen;
        const same =
          !!prev && prev.html === descriptionHtml && JSON.stringify(prev.record) === JSON.stringify(record);
        remember(itemId, same && prev ? prev : { record, html: descriptionHtml });
        if (live && !same) setFetched({ id: itemId, detail: { state: 'ok', data: record, html: descriptionHtml } });
      })
      .catch(() => {
        // With a copy on screen, a failed refresh leaves that copy in place.
        if (live) setFetched({ id: itemId, detail: { state: 'error' } });
      });
    return () => {
      live = false;
    };
  }, [itemId]);

  // Same behaviour as the project panel: native share sheet on touch devices, copy on desktop.
  const [shareState, setShareState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const shareTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(shareTimer.current), []);
  const shareProposal = async (id: string, title: string) => {
    const url = `${window.location.origin}/item/${encodeURIComponent(id)}`;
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

  // A different proposal: back to the top.
  useEffect(() => {
    setShareState('idle');
    bodyRef.current?.scrollTo?.({ top: 0 });
  }, [itemId, index]);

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

  if (!it) return null;

  const title = it.subject || '(Untitled)';
  const fullHref = itemId ? `/item/${encodeURIComponent(itemId)}` : null;
  const dateStr = fmtItemDate(it.date);
  // The description is formatted exactly as on the proposal page (headings, lists, links,
  // pictures). While it loads, a skeleton shows in its place. Only if it can't load does the
  // list's plain text stand in, with picture markers ("[image 2]") left out.
  const richHtml = detail.state === 'ok' ? detail.html : '';
  const paras = richHtml || detail.state === 'loading'
    ? []
    : htmlToText(it.description || '')
        .replace(/\[image\s+\d{1,2}\]/gi, '')
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean);

  // Portal to <body>: an ancestor with a transform would otherwise anchor position:fixed to itself.
  // The org accent lives on an ancestor ([data-org-type]), so carry it across to the portal.
  const orgType = document.querySelector('[data-org-type]')?.getAttribute('data-org-type') ?? undefined;
  return createPortal(
    <div data-org-type={orgType} style={{ display: 'contents' }}>
      <div className={'pj-scrim' + (closing ? ' out' : '')} onClick={requestClose} />
      <div className={'pj-panel' + (closing ? ' out' : '')} role="dialog" aria-modal="true" aria-label={title}>
        <div className="pj-panel-grab" aria-hidden="true">
          <span />
        </div>
        <div className="pj-panel-head">
          <div className="pj-panel-crumb">
            <span>{noun}</span>
          </div>
          {list.length > 1 ? (
            <div className="pj-panel-nav">
              <button aria-label={`Previous ${noun.toLowerCase()}`} disabled={index === 0} onClick={() => onStep(-1)}>
                ‹
              </button>
              <span>
                {index + 1}/{list.length}
              </span>
              <button aria-label={`Next ${noun.toLowerCase()}`} disabled={index === list.length - 1} onClick={() => onStep(1)}>
                ›
              </button>
            </div>
          ) : null}
          {fullHref ? (
            <a
              className="pj-panel-x pj-panel-open"
              href={fullHref}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open this ${noun.toLowerCase()} in a new tab`}
              title="Open in a new tab"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M14 4h6v6" />
                <path d="M20 4l-9 9" />
                <path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
              </svg>
            </a>
          ) : null}
          <button ref={closeRef} className="pj-panel-x" aria-label="Close" onClick={requestClose}>
            ×
          </button>
        </div>

        <div className="pj-panel-body" ref={bodyRef}>
          <h3 className="pj-panel-title" style={{ marginBottom: 12 }}>
            {title}
          </h3>
          {/* The person shows once the panel's own fetch has resolved who created the proposal. Only
              on community-layout orgs (POD groups and DD Government): a tracked government org's
              records come from imports, so there is no person to credit. */}
          <PanelMetaRow
            person={isCommunity && detail.state === 'ok' && detail.data.author ? { name: detail.data.author } : null}
            date={dateStr}
            status={it.status ? itemStatusLabel(it.status) : null}
            statusClass={it.status ? itemStatusClass(it.status) : undefined}
            number={it.itemNumber}
          >
            {it.type ? <PanelTag>{it.type}</PanelTag> : null}
          </PanelMetaRow>

          <div className="pj-lbl" style={{ marginBottom: 10 }}>
            Description
          </div>
          {richHtml ? (
            <div className="pj-rich">
              <ProposalDescription html={richHtml} />
            </div>
          ) : detail.state === 'loading' ? (
            <DescriptionSkeleton />
          ) : paras.length ? (
            paras.map((x, i) => (
              <p className="pj-para" key={i}>
                {x}
              </p>
            ))
          ) : (
            <p className="pj-para pj-empty">No description yet.</p>
          )}

          <ProposalTraceRow detail={detail} orgId={orgId} name={title} isCommunity={isCommunity} />

          {itemId ? <Comments key={itemId} target="item" targetId={itemId} /> : null}
        </div>

        {itemId ? (
          <div className="pj-panel-foot sugg-panel-foot">
            <span />
            <div className="sugg-foot-actions">
              <button
                type="button"
                className="sugg-corteza-link sugg-share"
                aria-label={`Share this ${noun.toLowerCase()}`}
                aria-live="polite"
                onClick={() => shareProposal(itemId, title)}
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
              <Link className="sugg-corteza-link" href={`/item/${encodeURIComponent(itemId)}`} target="_blank" rel="noopener noreferrer">
                View {noun.toLowerCase()} ↗
              </Link>
            </div>
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
