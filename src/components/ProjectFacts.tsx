// The start date and awarded amount, shared by the Projects tab and the project page so the two
// read the same way. No 'use client': the project page renders on the server.
import { makeFmt } from '@/lib/format';
import { fmtProjectDate } from '@/lib/text';

/** A date-only value ("2024-05-01") read as that day locally; parsed bare it would be UTC
 *  midnight, which shows as the day before anywhere west of Greenwich. */
const fmtStartDate = (d: string | null | undefined) =>
  fmtProjectDate(d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d}T00:00:00` : d);

/** The start date behind a calendar icon, the one date a project shows. */
export function StartDate({ date }: { date: string | null | undefined }) {
  const text = fmtStartDate(date);
  if (!text) return null;
  return (
    <span className="pj-start" title="Start date">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="4" width="18" height="18" rx="2" />
        <path d="M16 2v4M8 2v4M3 10h18" />
      </svg>
      <span className="sr-only">Started </span>
      {text}
    </span>
  );
}

// Awarded amounts are plain currency units, whatever scale the org's finance chart uses.
const fmtShort = makeFmt(false);

/** "$2.9M" on cards, "$2,851,620" where there is room; null when there is no amount. */
export function awardedAmount(reward: string | number | null | undefined, currency: string | null | undefined): { short: string; full: string } | null {
  const n = Number(reward);
  if (!reward || !Number.isFinite(n) || n <= 0) return null;
  const symbol = currency === 'INR' ? '₹' : '$';
  return {
    short: fmtShort(n).replace('$', symbol),
    full: symbol + n.toLocaleString('en-CA', { maximumFractionDigits: 0 }),
  };
}
