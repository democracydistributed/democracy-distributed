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
  /** Added by a member through the project page's Add bidders form, not imported from the City's data. */
  memberAdded: boolean;
  /** For a member-added bid: the member's public label (handle or member_xxxx), when it could be read. */
  addedBy: string | null;
  /** For a member-added bid: the link they gave to the City's document. */
  source: string | null;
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

/** What the Add bidders form may set as a bid's outcome. Must match the Bid module's Status options. */
export const BID_OUTCOMES = ['Bid received', 'Won', 'Not selected', 'Did not meet requirements', 'Disqualified'] as const;

/** The record meta tag the Add bidders form puts on every bid it creates (meta.via). The CSV
 *  importer tags its bids "import"; bids with neither tag came from older imports. */
export const MEMBER_BID_TAG = 'member';

/** One bid as read from Corteza, before it becomes a row. */
export interface BidRecord {
  id: string;
  values: Values;
  memberAdded?: boolean;
  addedBy?: string | null;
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

export function toBid(id: string, v: Values, extra: { memberAdded?: boolean; addedBy?: string | null } = {}): BidRow {
  const memberAdded = !!extra.memberAdded;
  return {
    id,
    // A bid with no name at all is still a bid the City received; say so rather than invent a name.
    name: clean(v.Organization_Text) ?? 'Name not published',
    status: clean(v.Status),
    amount: parseAmount(v.Amount),
    orgId: /^\d{1,20}$/.test((v.Organization ?? '').trim()) ? (v.Organization as string).trim() : null,
    hidden: isTrue(v.Hidden),
    memberAdded,
    addedBy: memberAdded ? (extra.addedBy ?? null) : null,
    // The form stores the member's link in Data_Source; imported bids use it for a source name, never shown here.
    source: memberAdded ? safeUrl(v.Data_Source) : null,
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
export function safeUrl(v: string | undefined): string | null {
  const s = (v ?? '').trim();
  return /^https?:\/\/\S+$/i.test(s) ? s : null;
}

export function toRequest(id: string, v: Values, bidRecords: BidRecord[], includeHidden: boolean): RequestBox {
  const bids = bidRecords.map((b) => toBid(b.id, b.values, b)).filter((b) => includeHidden || !b.hidden);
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

/** "$1,234,567" or "$1,234.50"; a currency other than CAD is named so it is never mistaken for dollars. */
export function formatAmount(n: number, currency: string | null): string {
  const frac = Number.isInteger(n) ? 0 : 2;
  const num = n.toLocaleString('en-CA', { minimumFractionDigits: frac, maximumFractionDigits: 2 });
  const c = (currency ?? '').toUpperCase();
  if (!c || c === 'CAD') return `$${num}`;
  return `${num} ${c}`;
}

// ---- Display helpers (never change stored data) ----

const KEEP_UPPER = new Set(['ULC', 'LLC', 'LLP', 'LP', 'PLC', 'DBA', 'USA', 'TTC', 'GEC', 'DTAH', 'CIMA', 'PBX', 'HDR', 'WSP', 'IBM', 'HVAC']);
const LEGAL_WORDS = new Set(['inc', 'ltd', 'ltee', 'co', 'corp', 'limited', 'incorporated', 'corporation', 'o/a']);
const SMALL_WORDS = new Set(['and', 'of', 'the', 'for', 'to', 'in', 'on', 'at', 'by', 'a', 'an', 'de', 'la', 'du', 'et']);

/** The name as people would write it: "LOCK UP SERVICES INC" -> "Lock Up Services Inc".
 *  A name that already has any lower-case letter is left exactly as the City wrote it. Short
 *  acronyms (ULC, LLC, HR, ...) stay in capitals. Display only: the stored text is never changed. */
export function displayName(raw: string): string {
  if (/[a-z]/.test(raw)) return raw;
  let first = true;
  return raw.replace(/\S+/g, (token) => {
    if (/^[O0]\/A$/i.test(token)) return 'O/A';
    const out = token.replace(/[A-Za-z]+/g, (w) => {
      const lower = w.toLowerCase();
      const isFirst = first;
      first = false;
      if (lower === 'ltd' || lower === 'ltee') return lower.charAt(0).toUpperCase() + lower.slice(1);
      if (KEEP_UPPER.has(w) || !/[aeiou]/i.test(w)) return w; // acronyms and vowel-less initialisms (HR, TTC)
      if (!isFirst && SMALL_WORDS.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    });
    first = false;
    return out;
  });
}

/** Two letters for an avatar: the first letters of the first two real words. */
export function initialsOf(raw: string): string {
  const words = displayName(raw)
    .split(/\s+/)
    .filter((w) => /[A-Za-z]/.test(w) && !SMALL_WORDS.has(w.toLowerCase()) && !LEGAL_WORDS.has(w.toLowerCase().replace(/[.,]/g, '')));
  const letters = words.length >= 2 ? words[0].match(/[A-Za-z]/)![0] + words[1].match(/[A-Za-z]/)![0] : (words[0] ?? raw).replace(/[^A-Za-z0-9]/g, '').slice(0, 2);
  return letters.toUpperCase() || '?';
}

const compactFmt = new Intl.NumberFormat('en-CA', { notation: 'compact', maximumSignificantDigits: 3 });

/** "$1.69M", "$236K", "$950". Other currencies are named so they are never mistaken for dollars. */
export function shortAmount(n: number, currency: string | null): string {
  const num = compactFmt.format(n);
  const c = (currency ?? '').toUpperCase();
  return !c || c === 'CAD' ? `$${num}` : `${num} ${c}`;
}

/** How far a bid sits from the winner's price: "+$236K" (higher) or "-$12K" (lower). */
export function diffAmount(n: number, winner: number, currency: string | null): string {
  const d = n - winner;
  return `${d >= 0 ? '+' : '-'}${shortAmount(Math.abs(d), currency)}`;
}

const REQUEST_WORDS: Record<string, string> = {
  RFQ: 'Request for quotation',
  RFP: 'Request for proposal',
  RFT: 'Request for tender',
  RFI: 'Request for information',
  RFSQ: 'Request for supplier qualification',
  NRFP: 'Negotiated request for proposal',
  REOI: 'Request for expressions of interest',
  OTP: 'Offer to purchase',
};
export const requestTypeWord = (t: string | null) => (t ? (REQUEST_WORDS[t.trim().toUpperCase()] ?? t) : 'Procurement request');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2023-07-05" is a calendar date, not a moment: reading it as UTC would show the day before in Toronto. */
export function dayLabel(s: string | null): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s ?? '');
  return m ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}` : null;
}

/** "Request for quotation · closed Aug 1, 2023". */
export function requestMeta(r: RequestBox): string {
  const end = dayLabel(r.end);
  const status = (r.status ?? '').toLowerCase();
  const when =
    status === 'cancelled'
      ? 'cancelled'
      : status === 'open'
        ? end ? `open until ${end}` : 'open'
        : end ? `closed ${end}` : status || null;
  return [requestTypeWord(r.type), when].filter(Boolean).join(' · ');
}

export interface RequestFacts {
  winners: BidRow[];
  others: BidRow[];
  pricedCount: number;
  anyPrice: boolean;
  /** Highest published price in the request, the length of the longest bar. */
  max: number | null;
  /** Several winners listed at one identical price: a ceiling for a supplier list, not a bid. */
  ceiling: boolean;
  /** The one price to show for the award, or null. Several winners: the published prices added up. */
  awardTotal: number | null;
  /** Only part of several winners' prices are published. */
  partial: boolean;
  /** One winner, every bid priced, and the winner's price is the lowest. */
  lowest: boolean;
}

export function requestFacts(bids: BidRow[]): RequestFacts {
  const winners = bids.filter((b) => isWon(b.status));
  const others = bids.filter((b) => !isWon(b.status));
  const priced = bids.filter((b) => b.amount != null);
  const pricedWinners = winners.filter((w) => w.amount != null);
  const ceiling = winners.length >= 2 && pricedWinners.length === winners.length && new Set(pricedWinners.map((w) => w.amount)).size === 1;
  const awardTotal = ceiling ? (pricedWinners[0].amount as number) : pricedWinners.length ? pricedWinners.reduce((s, w) => s + (w.amount as number), 0) : null;
  const lowest =
    winners.length === 1 && bids.length >= 2 && priced.length === bids.length && (winners[0].amount as number) <= Math.min(...priced.map((b) => b.amount as number));
  return {
    winners,
    others,
    pricedCount: priced.length,
    anyPrice: priced.length > 0,
    max: priced.length ? Math.max(...priced.map((b) => b.amount as number)) : null,
    ceiling,
    awardTotal,
    partial: winners.length > 1 && !ceiling && pricedWinners.length < winners.length,
    lowest,
  };
}

