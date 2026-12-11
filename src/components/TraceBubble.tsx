import Link from 'next/link';

/**
 * One bubble of a side panel's trace row: "Traces from" on the left, "Leads to" pinned right.
 * Gaps are dashed bubbles with a "+" badge. Shared by the project and proposal panels so the
 * two rows look the same.
 */
export default function TraceBubble({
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
  if (!href) return <span className={cls} title={title}>{inner}</span>;
  // A plain link (full page load) for /contribute, and for links with a query string, which
  // point at another tab or panel of an org page and are read when that page first loads.
  const plain = href.startsWith('/contribute') || href.includes('?');
  return plain ? (
    <a className={cls} href={href} title={title} aria-label={aria}>
      {inner}
    </a>
  ) : (
    <Link className={cls} href={href} title={title} aria-label={aria}>
      {inner}
    </Link>
  );
}
