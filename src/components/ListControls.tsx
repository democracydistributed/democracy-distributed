'use client';

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';

export type ListOption<T extends string> = { id: T; label: string; count?: number; hint?: string };

type Menu<T extends string> = {
  /** Heading of the menu, also used in the button's accessible name, e.g. "Show" or "Sort by". */
  title: string;
  options: ListOption<T>[];
  value: T;
  /** The usual choice. On phones, where the button is only an icon, a dot shows when another is picked. */
  defaultValue: T;
  onChange: (v: T) => void;
};

const FUNNEL = (
  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 5h16l-6 7.5V19l-4-2v-4.5z" />
  </svg>
);
const SORT = (
  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <path d="M4 7h16M7 12h10M10 17h4" />
  </svg>
);
const CHEVRON = (
  <svg className="lc-chev" aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
    <path d="M6 9l6 6 6-6" />
  </svg>
);

/**
 * The controls above an org list, in two rows with the chips that follow it: search on the left,
 * then a status menu and a sort menu on the right, then any action such as "+ New". On desktop
 * each menu button names the choice in effect ("Open 41", "Top"); on phones it is only an icon
 * and its menu opens as a sheet from the bottom of the screen.
 */
export default function ListControls<S extends string, O extends string>({
  search,
  status,
  sort,
  action,
}: {
  search?: { value: string; onChange: (v: string) => void; placeholder: string; label: string };
  status: Menu<S>;
  sort?: Menu<O>;
  action?: ReactNode;
}) {
  const [open, setOpen] = useState<'status' | 'sort' | null>(null);
  return (
    <div className="lc-row">
      {search ? (
        <input
          className="items-search lc-search"
          type="search"
          placeholder={search.placeholder}
          aria-label={search.label}
          autoComplete="off"
          value={search.value}
          onChange={(e) => search.onChange(e.target.value)}
        />
      ) : (
        <div className="lc-spacer" />
      )}
      <div className="lc-menus">
        <MenuButton menu={status} icon={FUNNEL} showCount open={open === 'status'} onOpen={(o) => setOpen(o ? 'status' : null)} />
        {sort ? <MenuButton menu={sort} icon={SORT} open={open === 'sort'} onOpen={(o) => setOpen(o ? 'sort' : null)} /> : null}
        {action}
      </div>
    </div>
  );
}

function MenuButton<T extends string>({
  menu,
  icon,
  showCount = false,
  open,
  onOpen,
}: {
  menu: Menu<T>;
  icon: ReactNode;
  showCount?: boolean;
  open: boolean;
  onOpen: (open: boolean) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const current = menu.options.find((o) => o.id === menu.value) ?? menu.options[0];
  // The listeners below read the latest onOpen without re-running (and re-focusing) on every render.
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;

  useEffect(() => {
    if (!open) return;
    // Focus the picked row, so arrow keys and Enter work straight away.
    const picked = menuRef.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]') ?? menuRef.current?.querySelector<HTMLButtonElement>('[role="radio"]');
    picked?.focus();
    function onDown(e: PointerEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) onOpenRef.current(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        onOpenRef.current(false);
        btnRef.current?.focus();
      }
    }
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  function pick(id: T) {
    menu.onChange(id);
    onOpen(false);
    btnRef.current?.focus();
  }

  function onMenuKey(e: ReactKeyboardEvent) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const rows = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? []);
    const i = rows.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    rows[(i + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length]?.focus();
  }

  const changed = menu.value !== menu.defaultValue;
  const name = `${menu.title}: ${current?.label ?? ''}${showCount && current?.count != null ? ` (${current.count.toLocaleString()})` : ''}`;

  return (
    <div className="lc-wrap" ref={wrapRef}>
      <button
        ref={btnRef}
        type="button"
        className={'lc-btn' + (open ? ' open' : '')}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={name}
        title={name}
        onClick={() => onOpen(!open)}
      >
        {icon}
        <span className="lc-btn-text">{current?.label}</span>
        {showCount && current?.count != null ? <span className="lc-count">{current.count.toLocaleString()}</span> : null}
        {CHEVRON}
        {changed ? <span className="lc-dot" aria-hidden="true" /> : null}
      </button>
      {open ? (
        <>
          <button type="button" className="lc-backdrop" aria-label="Close" tabIndex={-1} onClick={() => onOpen(false)} />
          <div className="lc-menu" role="dialog" aria-label={menu.title} ref={menuRef} onKeyDown={onMenuKey}>
            <div className="lc-menu-title">{menu.title}</div>
            <div role="radiogroup" aria-label={menu.title}>
              {menu.options.map((o) => (
                <button key={o.id} type="button" role="radio" aria-checked={o.id === menu.value} className="lc-opt" onClick={() => pick(o.id)}>
                  <span className="lc-radio" aria-hidden="true" />
                  <span className="lc-opt-main">
                    <span className="lc-opt-label">{o.label}</span>
                    {o.hint ? <span className="lc-opt-hint">{o.hint}</span> : null}
                  </span>
                  {o.count != null ? <span className="lc-opt-n">{o.count.toLocaleString()}</span> : null}
                </button>
              ))}
            </div>
            <div className="lc-menu-foot">
              <button type="button" className="lc-close" onClick={() => onOpen(false)}>
                Close
              </button>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
