'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchItems } from '@/lib/api';
import { fmtItemDate, stripHtml } from '@/lib/text';
import type { Item } from '@/lib/types';
import ProposalPanel, { itemStatusLabel } from '../ProposalPanel';

const PAGE = 25;
type Sort = 'newest' | 'oldest';
type View = 'open' | 'decided' | 'none';

/**
 * Which Item statuses still wait for a decision (IM-17). Everything else with a status is Decided;
 * a blank status gets its own "No status" tab, shown only when some item has none.
 */
export const OPEN_STATUSES = ['pending/upcoming', 'received', 'referred', 'deferred'];

const viewOf = (status?: string | null): View => {
  const k = (status ?? '').trim().toLowerCase();
  if (!k) return 'none';
  return OPEN_STATUSES.includes(k) ? 'open' : 'decided';
};

/** Short, friendly label for the status pill: Pending/Upcoming reads as "Open". */
const statusLabel = itemStatusLabel;

/** Reuses the Projects tab's pill colours. */
const statusClass = (status: string) => {
  const k = status.trim().toLowerCase();
  if (k === 'deferred') return 'back';
  if (OPEN_STATUSES.includes(k)) return 'prog';
  if (k === 'adopted' || k === 'adopted as amended') return 'done';
  if (k === 'lost' || k === 'withdrawn') return 'off';
  return 'todo';
};

export default function ItemsTab({ orgId, isCommunity = false }: { orgId: string; isCommunity?: boolean }) {
  // POD (community) orgs call these Proposals; government orgs call them Decisions.
  const noun = isCommunity ? 'proposal' : 'decision';
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>('open');
  const [type, setType] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('newest');
  const [visible, setVisible] = useState(PAGE);
  // Which proposal's side panel is open, as an index into the sorted, filtered list.
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const closePanel = useCallback(() => setOpenIdx(null), []);

  useEffect(() => {
    let alive = true;
    fetchItems(orgId)
      .then((d) => {
        if (!alive) return;
        setItems(d.items);
        // Start on a tab that has something in it.
        const counts = { open: 0, decided: 0, none: 0 };
        for (const it of d.items) counts[viewOf(it.status)]++;
        if (counts.open === 0) setView(counts.decided > 0 ? 'decided' : counts.none > 0 ? 'none' : 'open');
      })
      .catch((e: Error) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [orgId]);

  // Reset pagination whenever the filters change, and close the panel, whose index
  // points into the list those filters make.
  useEffect(() => {
    setVisible(PAGE);
    setOpenIdx(null);
  }, [view, type, query, sort]);

  const counts = useMemo(() => {
    const c = { open: 0, decided: 0, none: 0 };
    for (const it of items ?? []) c[viewOf(it.status)]++;
    return c;
  }, [items]);

  // Items in the active tab that match the search; the type chips count these.
  const base = useMemo(() => {
    const q = query.toLowerCase().trim();
    return (items ?? []).filter(
      (it) =>
        viewOf(it.status) === view &&
        (!q || (it.subject || '').toLowerCase().includes(q) || (it.itemNumber || '').toLowerCase().includes(q)),
    );
  }, [items, view, query]);

  const chips = useMemo(() => {
    const m = new Map<string, number>();
    for (const it of base) if (it.type) m.set(it.type, (m.get(it.type) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [base]);

  const list = useMemo(() => {
    const filtered = base.filter((it) => !type || it.type === type);
    const dated = filtered.filter((it) => it.date);
    const undated = filtered.filter((it) => !it.date);
    dated.sort((a, b) =>
      sort === 'newest' ? (b.date as string).localeCompare(a.date as string) : (a.date as string).localeCompare(b.date as string),
    );
    return [...dated, ...undated];
  }, [base, type, sort]);

  if (error) {
    return (
      <div className="items-state">
        <span className="items-state-err">⚠ Failed to load {noun}s</span>
        <span className="items-state-sub">{error}</span>
      </div>
    );
  }

  if (!items) {
    return <div className="items-state">Loading {noun}s…</div>;
  }

  if (items.length === 0) {
    return (
      <div className="items-state">
        No {noun}s on record yet.
        <br />
        <a href="/contribute" className="items-state-link">
          Contribute Data →
        </a>
      </div>
    );
  }

  const views: { id: View; label: string }[] = [
    { id: 'open', label: 'Open' },
    { id: 'decided', label: 'Decided' },
    ...(counts.none > 0 ? [{ id: 'none' as View, label: 'No status' }] : []),
  ];
  const intro =
    view === 'open'
      ? isCommunity
        ? 'Proposals still waiting for a decision. Read them, upvote the suggestions behind them, or answer their open questions.'
        : 'Items still waiting for a decision.'
      : view === 'decided'
        ? `${isCommunity ? 'Proposals' : 'Decisions'} that have been decided, and what was decided.`
        : `${isCommunity ? 'Proposals' : 'Items'} with no status recorded yet. Help fill it in.`;
  const shown = list.slice(0, visible);
  const remaining = list.length - visible;

  return (
    <>
      <div className="pj-tabs" role="tablist">
        {views.map((v) => (
          <button
            key={v.id}
            role="tab"
            aria-selected={view === v.id}
            className={'pj-tab' + (view === v.id ? ' on' : '')}
            onClick={() => {
              setView(v.id);
              setType(null);
            }}
          >
            {v.label} <span className="pj-chip-n">{counts[v.id]}</span>
          </button>
        ))}
      </div>
      <p className="items-intro">{intro}</p>
      <div className="pj-toolbar">
        <input
          className="items-search"
          type="search"
          placeholder={`Search ${noun}s`}
          aria-label={`Search ${noun}s`}
          autoComplete="off"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <label className="pj-sort">
          <span>Sort</span>
          <select value={sort} aria-label={`Sort ${noun}s`} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="newest">Newest</option>
            <option value="oldest">Oldest</option>
          </select>
        </label>
      </div>
      {chips.length > 0 ? (
        <div className="pj-chips" role="group" aria-label="Filter by type">
          <button className={'pj-chip' + (type === null ? ' on' : '')} aria-pressed={type === null} onClick={() => setType(null)}>
            All <span className="pj-chip-n">{base.length}</span>
          </button>
          {chips.map(([t, n]) => (
            <button
              key={t}
              className={'pj-chip' + (type === t ? ' on' : '')}
              aria-pressed={type === t}
              onClick={() => setType(type === t ? null : t)}
            >
              {t} <span className="pj-chip-n">{n}</span>
            </button>
          ))}
        </div>
      ) : null}

      <div id="items-list">
        {shown.length === 0 ? (
          <div className="items-state">
            {query.trim() || type ? `No ${noun}s match those filters.` : `No ${views.find((v) => v.id === view)?.label.toLowerCase()} ${noun}s.`}
          </div>
        ) : null}
        {shown.map((it, i) => {
          const dateStr = fmtItemDate(it.date);
          const desc = stripHtml(it.description);
          const href = it.itemId ? `/item/${encodeURIComponent(it.itemId)}` : null;
          return (
            <div
              className="proj-card pj-card-open item-card-v2"
              key={it.itemId || i}
              // Same as the Projects tab: a click opens the side panel. With a title link the link
              // is the tab stop; without one the card itself is focusable.
              tabIndex={href ? undefined : 0}
              onKeyDown={(e) => {
                if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  setOpenIdx(i);
                }
              }}
              onClick={(e) => {
                if ((e.target as HTMLElement).closest('a')) return;
                if ((e.metaKey || e.ctrlKey) && href) {
                  window.open(href, '_blank');
                  return;
                }
                setOpenIdx(i);
              }}
            >
              <div className="proj-hd">
                <div style={{ minWidth: 0 }}>
                  {href ? (
                    <Link
                      className="proj-name"
                      href={href}
                      style={{ textDecoration: 'none', color: 'inherit' }}
                      onClick={(e) => {
                        // Plain click opens the panel; Ctrl/Cmd/Shift/middle click keeps the normal link.
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                        e.preventDefault();
                        setOpenIdx(i);
                      }}
                    >
                      {it.subject || '(Untitled)'}
                    </Link>
                  ) : (
                    <span className="proj-name">{it.subject || '(Untitled)'}</span>
                  )}
                  <div className="pj-meta">
                    {it.itemNumber ? <span className="item-num">{it.itemNumber}</span> : null}
                    {it.type ? <span className="item-chip item-chip-type">{it.type}</span> : null}
                    {dateStr ? <span>{dateStr}</span> : null}
                  </div>
                </div>
                {it.status ? <span className={'pj-status ' + statusClass(it.status)}>{statusLabel(it.status)}</span> : null}
              </div>
              {desc ? <div className="proj-desc">{desc}</div> : null}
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
        <ProposalPanel
          orgId={orgId}
          isCommunity={isCommunity}
          list={list}
          index={openIdx}
          onClose={closePanel}
          onStep={(d) => setOpenIdx((i) => (i === null ? i : i + d))}
        />
      ) : null}
    </>
  );
}
