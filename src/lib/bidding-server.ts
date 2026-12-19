import { findAllRecords, findRecords, type FoundRecord, type WriteIdentity } from './corteza-write';
import { creatorLabels } from './creator-label';
import { MEMBER_BID_TAG, sortRequests, summarize, toRequest, type BidRecord, type BiddingSummaryMap, type RequestBox } from './bidding';

// Server-only reads for the Bidding section. The one write (a member adding a bidder) is in
// src/app/api/bidding/bids/route.ts.
// Project -> Procurement Request(s) (Linked_Project) -> Bids (Procurement_Request).

export const PROCUREMENT_REQUEST_MODULE_ID = '413363759466151937';
export const BID_MODULE_ID = '405007699047153665';

const ID = /^\d{1,20}$/;

/** One project's requests with their bids. Two targeted queries, however many bids the whole
 *  module holds. `includeHidden` is only ever true for an admin. */
export async function getProjectBidding(identity: WriteIdentity, projectId: string, includeHidden: boolean): Promise<RequestBox[]> {
  if (!ID.test(projectId)) return [];
  const prs = await findAllRecords(identity, PROCUREMENT_REQUEST_MODULE_ID, `Linked_Project='${projectId}'`);
  if (prs.length === 0) return [];

  const bidSets = await Promise.all(
    prs.map((p) => findAllRecords(identity, BID_MODULE_ID, `Procurement_Request='${p.recordID}'`)),
  );
  // Bids a member added through the form say who added them: one handle lookup per person.
  const labels = await creatorLabels(bidSets.flat().filter(isMemberBid).map((r) => r.createdBy));
  const boxes = prs.map((p, i) =>
    toRequest(
      p.recordID,
      p.values,
      bidSets[i].map((r) => (isMemberBid(r) ? { ...asBid(r), memberAdded: true, addedBy: labels.get(r.createdBy) ?? null } : asBid(r))),
      includeHidden,
    ),
  );
  return sortRequests(boxes);
}

const asBid = (r: FoundRecord): BidRecord => ({ id: r.recordID, values: r.values });

/** Added through the project page's form, which tags every bid it creates. */
const isMemberBid = (r: FoundRecord) => r.meta.via === MEMBER_BID_TAG;

// ---- Card summaries ----
//
// A card list needs a line for every project at once. Walking project by project would be one
// request per card, so this reads both modules whole (a few hundred records today) and keeps the
// answer for a minute. Public figures only: hidden bids are never counted, and it always runs as
// the anonymous account so a member's or admin's view can't leak into a shared cache.

const SUMMARY_TTL_MS = 60_000;
let summaryCache: { at: number; value: BiddingSummaryMap } | null = null;
let summaryInFlight: Promise<BiddingSummaryMap> | null = null;

export async function getBiddingSummaries(anon: WriteIdentity): Promise<BiddingSummaryMap> {
  if (summaryCache && Date.now() - summaryCache.at < SUMMARY_TTL_MS) return summaryCache.value;
  if (!summaryInFlight) {
    summaryInFlight = buildSummaries(anon)
      .then((value) => {
        summaryCache = { at: Date.now(), value };
        return value;
      })
      .finally(() => {
        summaryInFlight = null;
      });
  }
  return summaryInFlight;
}

async function buildSummaries(anon: WriteIdentity): Promise<BiddingSummaryMap> {
  const [prs, bids] = await Promise.all([
    findAllRecords(anon, PROCUREMENT_REQUEST_MODULE_ID, ''),
    findAllRecords(anon, BID_MODULE_ID, ''),
  ]);
  const bidsByRequest = new Map<string, FoundRecord[]>();
  for (const b of bids) {
    const key = b.values.Procurement_Request;
    if (!key) continue;
    const list = bidsByRequest.get(key) ?? [];
    list.push(b);
    bidsByRequest.set(key, list);
  }
  const boxesByProject = new Map<string, RequestBox[]>();
  for (const p of prs) {
    const projectId = p.values.Linked_Project;
    if (!projectId || !ID.test(projectId)) continue;
    const box = toRequest(p.recordID, p.values, (bidsByRequest.get(p.recordID) ?? []).map(asBid), false);
    boxesByProject.set(projectId, [...(boxesByProject.get(projectId) ?? []), box]);
  }
  const out: BiddingSummaryMap = {};
  for (const [projectId, boxes] of boxesByProject) {
    const s = summarize(boxes);
    if (s) out[projectId] = s;
  }
  return out;
}

/** Corteza decides who is an admin: an admin may change a bid, nobody else may. Checked with the
 *  member's own token. Signed-out visitors and ordinary members are never admins here. */
export async function isBidAdmin(identity: WriteIdentity): Promise<boolean> {
  if (identity.kind !== 'member') return false;
  const [sample] = await findRecords(identity, BID_MODULE_ID, '', { limit: 1 });
  return !!sample?.canUpdate;
}
