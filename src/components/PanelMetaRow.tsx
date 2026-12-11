import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';

/**
 * The one-line detail row under a side panel's heading, shared by the suggestion, proposal
 * and project panels so the three read the same way. Order: person, date, status, number,
 * then tags (passed as children, usually <PanelTag>). Blank values are left out.
 */
export default function PanelMetaRow({
  person,
  date,
  status,
  statusClass,
  number,
  orgType,
  children,
}: {
  /** Who wrote it: a handle (linked to their profile), anon_xxxxxx or member_xxxx (not linked).
   *  Suggestions, proposals and projects all pass one; null when the record has no creator. */
  person?: { name: string; anonymous?: boolean } | null;
  date?: string | null;
  /** Shown as the same coloured pill the list cards use. */
  status?: string | null;
  /** The pill's colour class: prog, todo, back, done or off (see .pj-status in globals.css). */
  statusClass?: string;
  number?: string | null;
  /** The org accent, for a panel portalled outside the [data-org-type] wrapper. */
  orgType?: string;
  children?: ReactNode;
}) {
  return (
    <div className="panel-meta" data-org-type={orgType}>
      {person ? <PanelPerson name={person.name} anonymous={person.anonymous} /> : null}
      {date ? <span>{date}</span> : null}
      {status ? <span className={'pj-status panel-meta-status ' + (statusClass ?? 'todo')}>{status}</span> : null}
      {number ? <span className="item-num">{number}</span> : null}
      {children}
    </div>
  );
}

/** A tag in the row (team, type, domain). Takes the org accent unless given a colour. */
export function PanelTag({ color, children }: { color?: string; children: ReactNode }) {
  const style: CSSProperties | undefined = color ? { color } : undefined;
  return (
    <span className="panel-tag" style={style}>
      {children}
    </span>
  );
}

/**
 * The profile page (/u/<handle>) for a name, or null when there isn't one: anonymous visitors
 * (anon_xxxxxx) and members whose handle can't be shown (member_xxxx) have no page. Those labels
 * come from authorLabel in src/lib/reactions-server.ts.
 */
export function profileHref(name: string, anonymous?: boolean): string | null {
  const n = name.trim();
  if (anonymous || !/^[A-Za-z0-9._-]{1,64}$/.test(n)) return null;
  if (/^anon_[0-9a-f]{6}$/.test(n) || /^member_[0-9a-f]{4}$/.test(n)) return null;
  return `/u/${encodeURIComponent(n)}`;
}

function PanelPerson({ name, anonymous }: { name: string; anonymous?: boolean }) {
  const avatar = (
    <span className={anonymous ? 'sugg-avatar-anon' : 'sugg-avatar'} aria-hidden="true">
      {anonymous ? '?' : name[0]?.toUpperCase()}
    </span>
  );
  const href = profileHref(name, anonymous);
  if (!href) {
    return (
      <span className="panel-meta-who">
        {avatar}
        <span className="panel-meta-name">{name}</span>
      </span>
    );
  }
  return (
    <Link className="panel-meta-who panel-meta-link" href={href} title={`See ${name}'s profile`}>
      {avatar}
      <span className="panel-meta-name">{name}</span>
    </Link>
  );
}
