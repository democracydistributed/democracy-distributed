'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export type FilterChip = { key: string; label: string; count: number };

/** Matches the CSS breakpoint where the chips become one sideways-scrolling row. */
const PHONE = '(max-width: 767px)';
/** On phones, this many chips show in the row before the "+ N more" menu. */
const PHONE_CHIPS = 3;

/**
 * "All" plus one chip per filter, with the rest in a "+ N more" menu; a chip picked from the menu
 * joins the row. Wider than a phone, the row shows the chips that fit on one line. On phones it
 * shows the first few chips, then "+ N more", in one row that scrolls sideways.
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
  const menuRef = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<number[] | null>(null); // indexes into chips; null = all
  const [open, setOpen] = useState(false);
  const [isPhone, setIsPhone] = useState(false);

  // Widths come from a hidden copy of every chip, so hidden ones can be measured too.
  useLayoutEffect(() => {
    const row = rowRef.current;
    const measure = measureRef.current;
    if (!row || !measure) return;
    const phone = window.matchMedia(PHONE);

    function fit() {
      if (!row || !measure) return;
      setIsPhone(phone.matches);
      const sel = chips.findIndex((c) => c.key === selected);
      if (phone.matches) {
        // A set number of chips, not what fits: the row scrolls, and "+ N more" sits at its end.
        if (chips.length <= PHONE_CHIPS + 1) return setShown(null);
        const first = chips.map((_, i) => i).filter((i) => i !== sel);
        return setShown(sel < 0 || sel < PHONE_CHIPS ? first.slice(0, PHONE_CHIPS) : [...first.slice(0, PHONE_CHIPS - 1), sel]);
      }
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
      const widths = Array.from(measure.children, (el) => el.getBoundingClientRect().width);
      const allW = widths[0];
      const chipW = widths.slice(1, -1);
      const moreW = widths[widths.length - 1];
      let space = row.clientWidth - allW;
      if (chipW.reduce((sum, w) => sum + gap + w, 0) <= space) return setShown(null);
      space -= gap + moreW;

      // Indexes of the leading chips that fit, leaving out `skip`.
      const leading = (room: number, skip: number) => {
        const out: number[] = [];
        for (let i = 0; i < chipW.length; i++) {
          if (i === skip) continue;
          room -= gap + chipW[i];
          if (room < 0) break;
          out.push(i);
        }
        return out;
      };
      let next = leading(space, -1);
      if (sel >= 0 && !next.includes(sel)) next = [...leading(space - gap - chipW[sel], sel), sel];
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
      const t = e.target as Node;
      if (!moreRef.current?.contains(t) && !menuRef.current?.contains(t)) setOpen(false);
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
      {c.label} <span className="pj-chip-n">{c.count}</span>
    </button>
  );
  const all = (
    <button className={'pj-chip' + (selected === null ? ' on' : '')} aria-pressed={selected === null} onClick={() => onSelect(null)}>
      All <span className="pj-chip-n">{total}</span>
    </button>
  );

  // On phones the menu sits outside the scrolling row, which would otherwise clip it, and opens
  // under the row at its full width. Wider screens keep it beside the "+ N more" button.
  const menu = open ? (
    <div
      ref={menuRef}
      className={
        'pj-more-menu' + (isPhone ? ' pj-more-menu-phone' : (moreRef.current?.offsetLeft ?? 0) < 260 ? ' from-left' : '')
      }
    >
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
  ) : null;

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
            {/* Opens leftwards, unless the button sits too near the left edge for that. */}
            {isPhone ? null : menu}
          </div>
        ) : null}
      </div>
      {isPhone && hidden.length > 0 ? menu : null}
    </div>
  );
}
