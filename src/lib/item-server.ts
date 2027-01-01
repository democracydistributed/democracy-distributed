import { cache } from 'react';
import {
  DD_NAMESPACE_ID,
  findAllRecords,
  findRecords,
  findRecordsWithTotal,
  getAnonymousToken,
  type FoundRecord,
  type WriteIdentity,
} from './corteza-write';
import { ITEM_MODULE_ID, PROJECT_MODULE_ID } from './projects-server';
import { fetchItemServer, fetchOrgServer } from './server-api';
import type { ItemRecordData, ItemRecordMeeting, ItemRecordProject, ItemRecordTransaction } from './types';

// Server-only. One Item (proposal / decision) for the item page, its side panel and its pictures,
// read straight from Corteza's REST API as the anonymous service account.
//
// This replaces the gateway's /item workflow (API_Item Record V3.x). That workflow ran about
// eight searches one after another (Item, Meeting, Projects, Suggestion links, Suggestion,
// Amendment, Constitution, Ledger), turned every record into text for its JavaScript step and
// saved each run to automation_sessions; the item page then waited for it and only afterwards
// asked the /org workflow for the org's name. Here the reads that don't depend on each other run
// at the same time, in two rounds at most, and the org's name and type come from the same round.
// The same pattern moved the Projects tab off the gateway (projects-server.ts, about 10-16 s to 2 s).
//
// The response keeps the shape the workflow returned (see ItemRecordData). Only the fields listed
// here go out, whatever else the records hold.

const ORGANIZATION_MODULE_ID = '387847963242790913';
const SUGGESTION_MODULE_ID = '404433918159355905';
const MEETING_MODULE_ID = '404424858680688641';
const LEDGER_MODULE_ID = '395676776111538177';
const ITEM_SUGGESTION_MODULE_ID = '404442977671446529';
const AMENDMENT_MODULE_ID = '458556545433665537';
/** Constitution's module ID isn't written down anywhere in the app, so it is looked up once by handle. */
const CONSTITUTION_HANDLE = 'Constitution';

const CORTEZA = 'https://app.democracydistributed.com';
const ID = /^\d{1,20}$/;

/** The workflow's limits, kept so the page shows the same lists. */
const SUGGESTION_LINK_LIMIT = 20;
const PAGE_SIZE = 500;

export interface ItemOrg {
  name: string | null;
  type: string | null;
}

export interface LoadedItem {
  item: ItemRecordData;
  /** The org the item belongs to (name and Type), or null when it has none or can't be read. */
  org: ItemOrg | null;
}

/** First value of a field, or null when it is missing or empty (the workflow's rule). */
function field(r: FoundRecord, name: string): string | null {
  const v = r.allValues.find((x) => x.name === name)?.value;
  return v ? v : null;
}

/** A Record field's IDs, skipping the "0" that form-edited records store for "none". */
function refs(r: FoundRecord, name: string): string[] {
  return [...new Set(r.allValues.filter((v) => v.name === name && v.value && v.value !== '0' && ID.test(v.value)).map((v) => v.value))];
}

const byId = (id: string) => `recordID = '${id}'`;
const anyOf = (ids: string[]) => ids.map(byId).join(' OR ');

let constitutionModuleId: Promise<string | null> | null = null;

/** Constitution's module ID, found by its handle once per server instance. */
function getConstitutionModuleId(identity: WriteIdentity): Promise<string | null> {
  if (!constitutionModuleId) {
    constitutionModuleId = (async () => {
      const url = `${CORTEZA}/api/compose/namespace/${DD_NAMESPACE_ID}/module/?${new URLSearchParams({ handle: CONSTITUTION_HANDLE })}`;
      const res = await fetch(url, {
        headers: { authorization: `Bearer ${identity.token}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      });
      const data = await res.json().catch(() => null);
      const id = data?.response?.set?.[0]?.moduleID;
      return typeof id === 'string' && ID.test(id) ? id : null;
    })().catch((e) => {
      console.warn('[item] could not look up the Constitution module:', (e as Error).message);
      return null;
    });
    // Don't keep a failed lookup: try again on the next request.
    constitutionModuleId.then((id) => { if (!id) constitutionModuleId = null; });
  }
  return constitutionModuleId;
}

/** Just the Item record itself. Used where only its own fields matter, e.g. its pictures. */
async function readItemRecord(identity: WriteIdentity, itemId: string): Promise<FoundRecord | null> {
  const [record] = await findRecords(identity, ITEM_MODULE_ID, byId(itemId), { limit: 1 });
  return record ?? null;
}

/** Item.Attachments IDs in upload order, as the workflow sent them. */
function attachmentIds(item: FoundRecord): string[] {
  return item.allValues
    .filter((v) => v.name === 'Attachments' && v.value)
    .map((v, i) => ({ id: String(v.value), place: typeof v.place === 'number' ? v.place : i }))
    .sort((a, b) => a.place - b.place)
    .map((a) => a.id);
}

/** The pictures attached to an item, for /api/item-image. One read, nothing else. */
export async function loadItemAttachments(itemId: string): Promise<string[] | null> {
  if (!ID.test(itemId)) return null;
  const who: WriteIdentity = { kind: 'anonymous', token: await getAnonymousToken() };
  const item = await readItemRecord(who, itemId);
  return item ? attachmentIds(item) : null;
}

async function loadItemUncached(itemId: string): Promise<LoadedItem> {
  if (!ID.test(itemId)) throw new Error('Item not found');
  const who: WriteIdentity = { kind: 'anonymous', token: await getAnonymousToken() };
  const byItem = `Item = '${itemId}'`;

  // Round one: everything that only needs the item's ID, all at once.
  // Round two (chained inside): the records those point to.
  const itemPart = readItemRecord(who, itemId).then(async (item) => {
    if (!item) return null;
    const meetingIds = refs(item, 'Meeting');
    const orgId = refs(item, 'Organization')[0] ?? null;
    const [meetings, orgs] = await Promise.all([
      meetingIds.length ? findRecords(who, MEETING_MODULE_ID, anyOf(meetingIds), { limit: meetingIds.length }).catch(() => []) : Promise.resolve([]),
      orgId ? findRecords(who, ORGANIZATION_MODULE_ID, byId(orgId), { limit: 1 }).catch(() => []) : Promise.resolve([]),
    ]);
    return { item, orgId, meetings, org: orgs[0] ?? null };
  });

  const suggestionPart = findRecordsWithTotal(who, ITEM_SUGGESTION_MODULE_ID, byItem, { limit: SUGGESTION_LINK_LIMIT })
    .then(async ({ records, total }) => {
      const suggestionIds = records.flatMap((r) => refs(r, 'Suggestion'));
      const first = suggestionIds[0];
      const [suggestion] = first ? await findRecords(who, SUGGESTION_MODULE_ID, byId(first), { limit: 1 }).catch(() => []) : [];
      return { suggestionIds, total, suggestion: suggestion ?? null };
    })
    .catch(() => ({ suggestionIds: [] as string[], total: 0, suggestion: null }));

  const constitutionPart = findRecords(who, AMENDMENT_MODULE_ID, `${byItem} AND Status = 'Passed'`, { limit: 1 })
    .then(async ([amendment]) => {
      const constitutionId = amendment ? refs(amendment, 'Constitution')[0] : undefined;
      if (!constitutionId) return null;
      const moduleId = await getConstitutionModuleId(who);
      if (!moduleId) return { id: constitutionId, name: null };
      const [rec] = await findRecords(who, moduleId, byId(constitutionId), { limit: 1 }).catch(() => []);
      return { id: constitutionId, name: rec ? field(rec, 'Name') : null };
    })
    .catch(() => null);

  const projectsPart = findAllRecords(who, PROJECT_MODULE_ID, byItem, undefined, PAGE_SIZE).catch(() => [] as FoundRecord[]);
  const ledgerPart = findAllRecords(who, LEDGER_MODULE_ID, byItem, undefined, PAGE_SIZE).catch(() => [] as FoundRecord[]);

  const [main, sug, constitution, projectRecords, ledgerRecords] = await Promise.all([
    itemPart, suggestionPart, constitutionPart, projectsPart, ledgerPart,
  ]);
  if (!main) throw new Error('Item not found');
  const { item, orgId, meetings, org } = main;

  const meetingDiscussedIn: ItemRecordMeeting[] = meetings.map((m) => ({
    meetingId: m.recordID,
    committee: field(m, 'Subject') ?? '',
    date: field(m, 'StartDateTime') ?? '',
    meetingNumber: field(m, 'Meeting_Number') ?? '',
  }));

  const projects: ItemRecordProject[] = projectRecords.map((p) => ({
    projectId: p.recordID,
    name: field(p, 'Project_Name') ?? '',
    phase: field(p, 'Status') ?? '',
    endDate: field(p, 'Due_Date') ?? '',
    budget: field(p, 'Financial_Reward'),
  }));

  const transactions: ItemRecordTransaction[] = ledgerRecords.map((l) => {
    const amount = field(l, 'Amount');
    return {
      transactionId: l.recordID,
      description: field(l, 'Description') ?? field(l, 'Merchant') ?? '',
      amount: amount ?? null,
      date: field(l, 'Date') ?? '',
    };
  });

  const data: ItemRecordData = {
    itemId: item.recordID,
    subject: field(item, 'Subject') ?? '',
    itemNumber: field(item, 'Item_Number') ?? '',
    status: field(item, 'Status') ?? '',
    type: field(item, 'Type') ?? '',
    organizationId: orgId ?? '',
    createdBy: item.createdBy && item.createdBy !== '0' ? item.createdBy : '',
    suggestionIds: sug.suggestionIds,
    date: field(item, 'Date') ?? '',
    plainSummary: field(item, 'Description') ?? '',
    attachments: attachmentIds(item),
    link: field(item, 'Link') ?? '',
    suggestion: sug.suggestion
      ? { suggestionId: sug.suggestion.recordID, subject: field(sug.suggestion, 'Subject') ?? undefined, count: sug.total || 1 }
      : null,
    vote: null,
    authorizedConstitution: constitution ? { id: constitution.id, name: constitution.name ?? undefined } : null,
    projects,
    transactions,
    meetingDiscussedIn,
  };

  return {
    item: data,
    org: org ? { name: field(org, 'Organization_Name'), type: field(org, 'Type') } : null,
  };
}

/** The old way, kept as a fallback: the /item workflow, then the /org workflow for the org's name.
 *  Used only if the direct read fails (for example, the anonymous account isn't set up on a preview). */
async function loadItemFromGateway(itemId: string): Promise<LoadedItem> {
  const item = await fetchItemServer(itemId);
  const orgId = item.organizationId || '';
  const org = orgId ? await fetchOrgServer(orgId).catch(() => null) : null;
  return { item, org: org ? { name: org.name ?? null, type: org.type ?? null } : null };
}

/** One item with everything the item page shows. generateMetadata and the page share one load
 *  per request (React cache), so the reads run once, not twice. Throws when the item can't be loaded. */
export const loadItem = cache(async (itemId: string): Promise<LoadedItem> => {
  try {
    return await loadItemUncached(itemId);
  } catch (e) {
    if ((e as Error).message === 'Item not found') throw e;
    console.warn('[item] direct read failed, using the gateway:', (e as Error).message);
    return loadItemFromGateway(itemId);
  }
});
