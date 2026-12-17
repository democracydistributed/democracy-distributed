// Bidding on projects: the shapes the browser receives, and the pure rules for building and
// summarising them. No fetching here, so it can be tested on its own (see bidding-server.ts
// for the Corteza reads).
//
// Data path: Project -> its Procurement Request(s) -> their Bids. A Bid's own Project and
// Bid_Number fields are deprecated and never read.

export interface BidRow {
  id: string;
  /** The bidder's name exactly as the City writes it (Organization_Text). */
  name: string;
  /** Won, Bid received, Not selected, Did not meet requirements, Disqualified; null when the record has none. */
  status: string | null;
  /** Null when no price was published. Never 0. */
  amount: number | null;
  /** The matched Organization record, when there is one. Only then is the name linked. */
  orgId: string | null;
  /** Only ever true for an admin, who is the only person sent hidden bids. */
  hidden: boolean;
}

export interface RequestBox {
  id: string;
  /** RFP, RFQ, RFI, RFT, NRFP, RFSQ, OTP or REOI. */
  type: string | null;
  /** Open, Closed, Evaluating, Awarded or Cancelled. */
  status: string | null;
  /** The City's 10-digit document number. */
  docNumber: string | null;
  title: string | null;
  start: string | null;
  end: string | null;
  currency: string | null;
  dataSource: string | null;
  /** The City's own page for this document, when one is recorded. */
  sourceLink: string | null;
  /** Winners first, then the rest alphabetically. Never sorted by price. */
  bids: BidRow[];
}

export interface BiddingResponse {
  requests: RequestBox[];
}

/** What a project card shows. */
export interface BiddingSummary {
  /** The first winner's name (alphabetical), or null when none is recorded. */
  winner: string | null;
  /** Further winners beyond the one named. */
  moreWinners: number;
  bidCount: number;
}

export type BiddingSummaryMap = Record<string, BiddingSummary>;

type Values = Record<string, string | undefined>;

const clean = (v: string | undefined) => {
  const s = (v ?? '').trim();
  return s ? s : null;
};

const isTrue = (v: string | undefined) => ['1', 'true', 'yes'].includes((v ?? '').trim().toLowerCase());

/** Corteza hands numbers back as text. Empty, non-numeric and zero all mean "not published". */
export function parseAmount(v: string | undefined): number | null {
  const s = (v ?? '').trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export const isWon = (status: string | null | undefined) => (status ?? '').trim().toLowerCase() === 'won';

const byName = (a: BidRow, b: BidRow) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.id.localeCompare(b.id);

/** Winners first, then everyone else, each group A to Z. Price plays no part. */
export function sortBids(rows: BidRow[]): BidRow[] {
  const won = rows.filter((r) => isWon(r.status)).sort(byName);
  const rest = rows.filter((r) => !isWon(r.status)).sort(byName);
  return [...won, ...rest];
}

export function toBid(id: string, v: Values): BidRow {
  return {
    id,
    // A bid with no name at all is still a bid the City received; say so rather than invent a name.
    name: clean(v.Organization_Text) ?? 'Name not published',
    status: clean(v.Status),
    amount: parseAmount(v.Amount),
    orgId: /^\d{1,20}$/.test((v.Organization ?? '').trim()) ? (v.Organization as string).trim() : null,
    hidden: isTrue(v.Hidden),
  };
}

/** The request's title comes from Request_Description, which is stored as HTML. */
function plainText(html: string | undefined): string | null {
  const s = (html ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
  return s || null;
}

/** Only a web address the City's page could really be. Anything else is dropped, never linked. */
function safeUrl(v: string | undefined): string | null {
  const s = (v ?? '').trim();
  return /^https?:\/\/\S+$/i.test(s) ? s : null;
}

export function toRequest(id: string, v: Values, bidRecords: { id: string; values: Values }[], includeHidden: boolean): RequestBox {
  const bids = bidRecords.map((b) => toBid(b.id, b.values)).filter((b) => includeHidden || !b.hidden);
  return {
    id,
    type: clean(v.Request_Type),
    status: clean(v.Status),
    docNumber: clean(v.Procurement_Request_Number),
    title: plainText(v.Request_Description),
    start: clean(v.Start_Date),
    end: clean(v.End_Date),
    currency: clean(v.Currency),
    dataSource: clean(v.Data_Source),
    sourceLink: safeUrl(v.Source_Link),
    bids: sortBids(bids),
  };
}

/** Newest request first (by start date), so a project with several shows the latest on top. */
export function sortRequests(rs: RequestBox[]): RequestBox[] {
  return [...rs].sort((a, b) => (b.start ?? '').localeCompare(a.start ?? '') || (a.docNumber ?? '').localeCompare(b.docNumber ?? ''));
}

/** One line's worth of facts for a project across all its requests, or null when there are no bids. */
export function summarize(requests: RequestBox[]): BiddingSummary | null {
  const all = requests.flatMap((r) => r.bids);
  if (all.length === 0) return null;
  const winners = sortBids(all.filter((b) => isWon(b.status)));
  return {
    winner: winners[0]?.name ?? null,
    moreWinners: Math.max(0, winners.length - 1),
    bidCount: all.length,
  };
}

/** "Won by LOCK UP SERVICES INC · 3 bids". No money, ever. */
export function summaryLine(s: BiddingSummary): string {
  const bids = `${s.bidCount} ${s.bidCount === 1 ? 'bid' : 'bids'}`;
  if (!s.winner) return bids;
  const more = s.moreWinners > 0 ? ` +${s.moreWinners}` : '';
  return `Won by ${s.winner}${more} · ${bids}`;
}

/** "$1,234,567" or "$1,234.50"; a currency other than CAD is named so it is never mistaken for dollars. */
export function formatAmount(n: number, currency: string | null): string {
  const frac = Number.isInteger(n) ? 0 : 2;
  const num = n.toLocaleString('en-CA', { minimumFractionDigits: frac, maximumFractionDigits: 2 });
  const c = (currency ?? '').toUpperCase();
  if (!c || c === 'CAD') return `$${num}`;
  return `${num} ${c}`;
}
