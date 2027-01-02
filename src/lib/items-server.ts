import { findAllRecords, getAnonymousToken, type FoundRecord, type WriteIdentity } from './corteza-write';
import { ITEM_MODULE_ID } from './projects-server';
import { clampWords, stripHtml } from './text';
import type { Item, ItemsResponse } from './types';

// Server-only. An org's proposals (Items) for the Proposals tab and the sitemap, read straight
// from Corteza's REST API as the anonymous service account.
//
// This replaces the gateway's /items workflow, which stopped at 500 records without saying so
// (City of Toronto has more than twice that) and saved every run to automation_sessions.
//
// The response keeps the fields the workflow returned. The one difference: the description is
// a short plain-text snippet, because the list only shows two lines of it and the side panel
// fetches the full record itself. Only the fields listed below go out.

const ID = /^\d{1,20}$/;

/** Records per request while paging. Corteza follows a cursor, so nothing is ever cut off. */
const PAGE_SIZE = 1000;

/** Enough to fill the two lines on a card. */
const SNIPPET_LENGTH = 300;

async function findOrgItems(orgId: string): Promise<FoundRecord[]> {
  if (!ID.test(orgId)) throw new Error('Unknown organization');
  const who: WriteIdentity = { kind: 'anonymous', token: await getAnonymousToken() };
  return findAllRecords(who, ITEM_MODULE_ID, `Organization = '${orgId}'`, undefined, PAGE_SIZE);
}

/** Just the org's Item IDs, for the sitemap. */
export async function loadOrgItemIds(orgId: string): Promise<string[]> {
  return (await findOrgItems(orgId)).map((r) => r.recordID);
}

export async function loadOrgItems(orgId: string): Promise<ItemsResponse> {
  const records = await findOrgItems(orgId);
  const items = records.map((r) => {
    const field = (name: string) => r.values[name] || null;
    const description = stripHtml(field('Description'));
    return {
      itemId: r.recordID,
      subject: field('Subject'),
      itemNumber: field('Item_Number'),
      date: field('Date'),
      type: field('Type'),
      status: field('Status'),
      description: description ? clampWords(description, SNIPPET_LENGTH) : null,
    } as Item;
  });
  return { items };
}
