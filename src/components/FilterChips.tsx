'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export type FilterChip = { key: string; label: string; count: number };

/** Matches the CSS breakpoint for phones, where the chips may take two lines. */
const PHONE = '(max-width: 767px)';

/**
 * "All" plus one chip per filter. Only the chips that fit are shown and the rest sit in a
 * "+ N more" menu; a chip picked from the menu joins the row. Wider screens use one line; phones
 * use up to two, so a few chips still show before the menu even with long department names.
 */
export default function FilterChips({
  label,
  total,
  chips,
  selected,
  onSelect,
}: {
  label: string;
  total: number;
  chips: FilterChip[];
  selected: string | null;
  onSelect: (key: string | null) => void;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<number[] | null>(null); // indexes into chips; null = all
  const [open, setOpen] = useState(false);

  // Widths come from a hidden copy of every chip, so hidden ones can be measured too.
  useLayoutEffect(() => {
    const row = rowRef.current;
    const measure = measureRef.current;
    if (!row || !measure) return;
    const phone = window.matchMedia(PHONE);

    function fit() {
      if (!row || !measure) return;
      const lines = phone.matches ? 2 : 1;
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
      const max = row.clientWidth;
      const widths = Array.from(measure.children, (el) => Math.min(el.getBoundingClientRect().width, max));
      const allW = widths[0];
      const chipW = widths.slice(1, -1);
      const moreW = widths[widths.length - 1];

      // Lays the widths out the way flex-wrap does and says whether they take `lines` lines or fewer.
      const fits = (ws: number[]) => {
        let used = 1;
        let x = 0;
        for (const w of ws) {
          if (x > 0 && x + gap + w > max) {
            used++;
            x = w;
          } else x += (x > 0 ? gap : 0) + w;
          if (used > lines) return false;
        }
        return true;
      };
      if (fits([allW, ...chipW])) return setShown(null);

      // Indexes of the leading chips that fit before `tail` (the picked chip, if any, then "+ more").
      const leading = (tail: number[], skip: number) => {
        const out: number[] = [];
        for (let i = 0; i < chipW.length; i++) {
          if (i === skip) continue;
          if (!fits([allW, ...[...out, i].map((j) => chipW[j]), ...tail])) break;
          out.push(i);
        }
        return out;
      };
      const sel = chips.findIndex((c) => c.key === selected);
      let next = leading([moreW], -1);
      if (sel >= 0 && !next.includes(sel)) next = [...leading([chipW[sel], moreW], sel), sel];
      setShown(next);
    }

    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(row);
    phone.addEventListener('change', fit);
    document.fonts?.ready.then(fit);
    return () => {
      observer.disconnect();
      phone.removeEventListener('change', fit);
    };
  }, [chips, selected, total]);

  useEffect(() => {
    if (!open) return;
    function onDown(e: PointerEvent) {
      if (!moreRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      setOpen(false);
      moreRef.current?.querySelector('button')?.focus();
    }
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const visible = shown ? shown.map((i) => chips[i]).filter(Boolean) : chips;
  const hidden = shown ? chips.filter((_, i) => !shown.includes(i)) : [];

  const chip = (c: FilterChip) => (
    <button
      key={c.key}
      className={'pj-chip' + (selected === c.key ? ' on' : '')}
      aria-pressed={selected === c.key}
      onClick={() => onSelect(selected === c.key ? null : c.key)}
    >
      <span className="pj-chip-l">{c.label}</span> <span className="pj-chip-n">{c.count}</span>
    </button>
  );
  const all = (
    <button className={'pj-chip' + (selected === null ? ' on' : '')} aria-pressed={selected === null} onClick={() => onSelect(null)}>
      All <span className="pj-chip-n">{total}</span>
    </button>
  );

  return (
    <div className="pj-chips-wrap">
      <div ref={measureRef} className="pj-chips-measure" aria-hidden="true">
        {all}
        {chips.map(chip)}
        <button className="pj-chip">+ {chips.length} more ▾</button>
      </div>
      <div ref={rowRef} className="pj-chips" role="group" aria-label={label}>
        {all}
        {visible.map(chip)}
        {hidden.length > 0 ? (
          <div ref={moreRef} className="pj-more">
            <button className="pj-chip" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
              + {hidden.length} more <span aria-hidden="true">▾</span>
            </button>
            {open ? (
              // Opens leftwards, unless the button sits too near the left edge for that.
              <div className={'pj-more-menu' + ((moreRef.current?.offsetLeft ?? 0) < 260 ? ' from-left' : '')}>
                {hidden.map((c) => (
                  <button
                    key={c.key}
                    onClick={() => {
                      setOpen(false);
                      onSelect(c.key);
                    }}
                  >
                    <span>{c.label}</span>
                    <span className="pj-chip-n">{c.count}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
