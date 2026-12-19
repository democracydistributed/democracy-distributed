import { NextRequest, NextResponse } from 'next/server';
import { createRecord, getWriteIdentity, readRecord, ReauthRequired, type RecordValue } from '@/lib/corteza-write';
import { BID_MODULE_ID, PROCUREMENT_REQUEST_MODULE_ID } from '@/lib/bidding-server';
import { BID_OUTCOMES, MEMBER_BID_TAG, safeUrl } from '@/lib/bidding';

// A signed-in member adds one bidder to a procurement request from the project page.
//
// Always written with the member's own Corteza token, never the anonymous or an admin account:
// the bid is theirs (they may edit or delete it under dd_userSelfEdit), and the Bid afterCreate
// workflow credits the reputation points to whoever created it. Signed-out visitors can't add.

export const dynamic = 'force-dynamic';

const ID = /^\d{1,20}$/;
const MAX_NAME = 200;
const MAX_URL = 1000;
const MAX_AMOUNT = 1e12;
const OUTCOMES = new Set<string>(BID_OUTCOMES);

function fail(error: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ ok: false, error, ...extra }, { status, headers: { 'cache-control': 'no-store' } });
}

/** "1,693,618.58", "$1693618.58" and "1693618.58 CAD" are all one price. Empty means not published. */
function parsePrice(v: unknown): number | null | 'bad' {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 && v <= MAX_AMOUNT ? v : 'bad';
  if (typeof v !== 'string') return 'bad';
  const s = v.trim().replace(/^\$|\s*CAD$/i, '').replace(/[\s,$]/g, '');
  if (!s) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return 'bad';
  const n = Number(s);
  return n > 0 && n <= MAX_AMOUNT ? n : 'bad';
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail('Invalid request body', 400);
  }

  // Allow-list: only these fields are read. Hidden, Organization, Bid_Key and the rest are never
  // set from the page.
  const projectId = typeof body.projectId === 'string' ? body.projectId.trim() : '';
  const requestId = typeof body.requestId === 'string' ? body.requestId.trim() : '';
  const name = typeof body.name === 'string' ? body.name.replace(/\s+/g, ' ').trim() : '';
  const outcome = typeof body.outcome === 'string' ? body.outcome : 'Bid received';
  const price = parsePrice(body.price);
  const sourceRaw = typeof body.source === 'string' ? body.source.trim() : '';
  const source = sourceRaw.length <= MAX_URL ? safeUrl(sourceRaw) : null;

  if (!ID.test(projectId) || !ID.test(requestId)) return fail('Unknown procurement request', 400);
  if (!name) return fail('Please write the bidder’s name.', 400);
  if (name.length > MAX_NAME) return fail(`Please keep the name under ${MAX_NAME} characters.`, 400);
  if (!OUTCOMES.has(outcome)) return fail('Please pick an outcome.', 400);
  if (price === 'bad') return fail('The price should be a number, like 1693618.58.', 400);
  if (!source) return fail('Please add a link to the City document, starting with https://', 400);

  try {
    const identity = await getWriteIdentity(req);
    if (identity.kind !== 'member') return fail('Please sign in to add bidders.', 401, { signin: true });

    // The request ID comes from the page: confirm it's a real request on this project.
    const pr = await readRecord(identity, PROCUREMENT_REQUEST_MODULE_ID, requestId);
    if (!pr || (pr.Linked_Project ?? '').trim() !== projectId) return fail('Unknown procurement request', 400);

    const values: RecordValue[] = [
      { name: 'Procurement_Request', value: requestId },
      { name: 'Organization_Text', value: name },
      { name: 'Status', value: outcome },
      { name: 'Data_Source', value: source },
    ];
    if (price != null) values.push({ name: 'Amount', value: String(price) });

    const id = await createRecord(identity, BID_MODULE_ID, values, { via: MEMBER_BID_TAG });
    return NextResponse.json({ ok: true, id }, { headers: { 'cache-control': 'no-store' } });
  } catch (e) {
    if (e instanceof ReauthRequired) {
      console.warn('[api/bidding/bids] reauth required:', e.reason);
      return fail(e.message, 401, { reauth: true });
    }
    console.error('[api/bidding/bids] create failed:', e);
    return fail('Something went wrong, please try again.', 502);
  }
}
