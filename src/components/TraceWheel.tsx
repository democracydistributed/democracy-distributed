'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchSuggestions } from '@/lib/api';

export type TraceLink = {
  key: string;
  /** Small label above the title, e.g. "Suggestion" or "Project". */
  kind: string;
  title: string;
  href: string | null;
  icon: string;
  /** For suggestions whose title isn't known yet: filled in from the org's suggestion list. */
  suggestionId?: string;
};

const ROW = 66; // vertical distance between the front bubble and a neighbour
const BUBBLE_H = 56;
const R = 150; // radius of the wheel's arc
const STEP = 26; // degrees between links on the arc
const WHEEL_STEP = 40; // scroll distance (px) that turns the wheel one link
const WHEEL_GAP = 140; // fewest ms between two wheel-driven turns
const WHEEL_IDLE = 200; // a pause this long starts a new scroll gesture

/**
 * One side of a record's trace (IM-17): "Traces from" on the left, "Leads to" on the right.
 * One link shows as a single bubble. More than one sit on a wheel: the front one is the link,
 * the others curve away above and below, smaller and faded. Scroll, swipe, arrow keys or a tap
 * on a faded one turns it. The wheel loops, so with three or more links there is always one
 * above and one below; with two, the other waits below.
 */
export default function TraceWheel({
  side,
  links: initialLinks,
  emptyLabel,
  emptyHref,
  orgId,
}: {
  side: 'from' | 'to';
  links: TraceLink[];
  emptyLabel: string;
  emptyHref: string;
  /** When given, suggestion titles that the record didn't include are looked up here. */
  orgId?: string;
}) {
  const right = side === 'to';
  const heading = right ? 'Leads to' : 'Traces from';
  const [links, setLinks] = useState(initialLinks);
  const [pick, setPick] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const lastTurn = useRef(0);
  const touchY = useRef<number | null>(null);
  const n = links.length;

  // Fill in suggestion titles the record didn't carry (only the first one comes with the record).
  useEffect(() => {
    const missing = initialLinks.filter((l) => l.suggestionId && !l.title);
    if (!orgId || missing.length === 0) return;
    let alive = true;
    fetchSuggestions(orgId)
      .then((d) => {
        if (!alive) return;
        const byId = new Map(d.suggestions.map((s) => [s.suggestionId, s.subject || '']));
        setLinks((cur) => cur.map((l) => (l.suggestionId && !l.title ? { ...l, title: byId.get(l.suggestionId) || 'Suggestion' } : l)));
      })
      .catch(() => {
        if (alive) setLinks((cur) => cur.map((l) => (l.suggestionId && !l.title ? { ...l, title: 'Suggestion' } : l)));
      });
    return () => {
      alive = false;
    };
  }, [initialLinks, orgId]);

  const turn = (d: number, throttle = true) => {
    if (n < 2) return;
    const now = Date.now();
    if (throttle && now - lastTurn.current < 280) return;
    lastTurn.current = now;
    setPick((p) => (p + d + n) % n);
  };

  // A wheel turn shouldn't also scroll the page, so this listener can't be passive.
  // Small movements (a gentle trackpad scroll) are added up until they amount to one step, and a
  // steady scroll keeps turning, at most one step every WHEEL_GAP ms.
  useEffect(() => {
    const el = boxRef.current;
    if (!el || n < 2) return;
    let acc = 0;
    let lastEvent = 0;
    let lastStep = 0;
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY === 0) return;
      e.preventDefault();
      const now = Date.now();
      if (now - lastEvent > WHEEL_IDLE) acc = 0; // a new gesture starts from zero
      lastEvent = now;
      // Mice may report lines or pages rather than pixels.
      acc += e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 100 : e.deltaY;
      if (Math.abs(acc) < WHEEL_STEP || now - lastStep < WHEEL_GAP) return;
      lastStep = now;
      lastTurn.current = now;
      const dir = acc > 0 ? 1 : -1; // read before the reset: the updater below runs later
      acc = 0;
      setPick((p) => (p + dir + n) % n);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [n]);

  const placed = useMemo(
    () =>
      links.map((l, i) => {
        // Offset from the front link, on a loop: two links -> the other sits below;
        // three or more -> one above and one below.
        let k = (((i - pick) % n) + n) % n;
        if (n >= 3 && k > n / 2) k -= n;
        if (n >= 3 && k === n / 2) k = -k;
        const far = Math.abs(k);
        const a = (k * STEP * Math.PI) / 180;
        const inward = right ? -1 : 1;
        const x = Math.round(inward * R * (1 - Math.cos(a)));
        const y = Math.round(k * ROW);
        const scale = far === 0 ? 1 : far === 1 ? 0.86 : 0.72;
        return { l, i, k, far, transform: `translate(${x}px, ${y}px) scale(${scale})` };
      }),
    [links, pick, n, right],
  );

  if (n === 0) {
    return (
      <div className={'tw' + (right ? ' tw-right' : '')}>
        <a className={'pj-bub gap tw-solo' + (right ? ' right' : '')} href={emptyHref}>
          <span className="pj-bub-ic" aria-hidden="true">
            +
          </span>
          <span className="pj-bub-txt">
            <span className="pj-bub-lbl">{heading}</span>
            <span className="pj-bub-val">{emptyLabel}</span>
          </span>
        </a>
      </div>
    );
  }

  const up = n >= 3 ? ROW : 0;
  const down = n >= 2 ? ROW : 0;
  const label = (l: TraceLink, i: number) => `${heading} · ${l.kind}${n > 1 ? ` · ${i + 1} of ${n}` : ''}`;

  return (
    <div className={'tw' + (right ? ' tw-right' : '')}>
      <div
        ref={boxRef}
        className="tw-box"
        style={{ height: up + BUBBLE_H + down, touchAction: n > 1 ? 'pan-x' : undefined }}
        tabIndex={n > 1 ? 0 : undefined}
        role={n > 1 ? 'group' : undefined}
        aria-label={n > 1 ? `${heading}: ${n} links. Use the arrow keys, scroll or swipe to turn.` : undefined}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            turn(1, false);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            turn(-1, false);
          }
        }}
        onTouchStart={(e) => {
          touchY.current = e.touches[0].clientY;
        }}
        onTouchEnd={(e) => {
          if (touchY.current == null) return;
          const dy = touchY.current - e.changedTouches[0].clientY;
          touchY.current = null;
          if (Math.abs(dy) > 24) turn(dy > 0 ? 1 : -1, false);
        }}
      >
        {placed.map(({ l, i, far, transform }) => {
          const style = {
            top: up,
            transform,
            opacity: far === 0 ? 1 : far === 1 ? 0.5 : 0,
            zIndex: 10 - far,
            pointerEvents: far > 1 ? ('none' as const) : undefined,
          };
          const inner = (
            <>
              <span className="pj-bub-ic" aria-hidden="true">
                {l.icon}
              </span>
              <span className="pj-bub-txt">
                <span className="pj-bub-lbl">{label(l, i)}</span>
                <span className="pj-bub-val">{l.title || '…'}</span>
              </span>
            </>
          );
          const cls = 'pj-bub tw-item' + (right ? ' right' : '') + (far === 0 ? ' front' : ' back');
          if (far !== 0) {
            return (
              <button
                key={l.key}
                type="button"
                className={cls}
                style={style}
                tabIndex={-1}
                aria-hidden={far > 1 ? true : undefined}
                onClick={() => setPick(i)}
              >
                {inner}
              </button>
            );
          }
          return l.href ? (
            <Link key={l.key} className={cls} style={style} href={l.href}>
              {inner}
            </Link>
          ) : (
            <span key={l.key} className={cls} style={style}>
              {inner}
            </span>
          );
        })}
      </div>
    </div>
  );
}
