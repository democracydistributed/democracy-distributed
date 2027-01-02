import { findAllRecords, getAnonymousToken, type FoundRecord, type WriteIdentity } from './corteza-write';
import { ORGANIZATION_MODULE_ID } from './reactions-server';
import { clampWords, stripHtml } from './text';
import type { OrgSummary, OrgsResponse } from './types';

// Server-only. The list of public organizations for the Browse page, member activity, the
// Contribute page and the sitemap, read straight from Corteza's REST API as the anonymous
// service account.
//
// This replaces the gateway's /orgs workflow. It returns the same fields, with one difference:
// the description is a short plain-text snippet. Only the fields listed below go out, and only
// for organizations marked Public.

const JURISDICTION_MODULE_ID = '387847963233157121';

/** Records per request while paging. Corteza follows a cursor, so nothing is ever cut off. */
const PAGE_SIZE = 1000;

/** Enough for the description on a Browse card. */
const SNIPPET_LENGTH = 300;

async function anonymous(): Promise<WriteIdentity> {
  return { kind: 'anonymous', token: await getAnonymousToken() };
}

/** Neither list is ever really empty, so an empty one means the read went wrong (an unreadable
 *  answer, or the account lost access). Fail, so it isn't shown or cached as if it were true. */
async function findSome(who: WriteIdentity, moduleId: string, query: string, what: string): Promise<FoundRecord[]> {
  const records = await findAllRecords(who, moduleId, query, undefined, PAGE_SIZE);
  if (!records.length) throw new Error(`Corteza returned no ${what}`);
  return records;
}

function findPublicOrgs(who: WriteIdentity): Promise<FoundRecord[]> {
  return findSome(who, ORGANIZATION_MODULE_ID, 'Public = true', 'public organizations');
}

/** Just each public org's ID and name: no jurisdiction lookup needed. */
export async function loadOrgNames(): Promise<{ orgId: string; name: string | null }[]> {
  const records = await findPublicOrgs(await anonymous());
  return records.map((r) => ({ orgId: r.recordID, name: r.values.Organization_Name || null }));
}

export async function loadOrgs(): Promise<OrgsResponse> {
  const who = await anonymous();
  const [records, jurisdictions] = await Promise.all([
    findPublicOrgs(who),
    findSome(who, JURISDICTION_MODULE_ID, '', 'jurisdictions'),
  ]);
  const byId = new Map(jurisdictions.map((j) => [j.recordID, j.values]));

  const orgs = records.map((r) => {
    const field = (name: string) => r.values[name] || null;
    // Country and state are stamped on each Jurisdiction, so there's no parent chain to climb.
    const j = byId.get(r.values.Jurisdiction);
    const jur = (name: string) => j?.[name] || null;
    const type = field('Type');
    const cityLike = ['City', 'Virtual City', 'District'].includes(jur('Type') ?? '');
    const description = stripHtml(field('Description'));
    return {
      orgId: r.recordID,
      name: field('Organization_Name'),
      type,
      subType: field('Sub_Type'),
      description: description ? clampWords(description, SNIPPET_LENGTH) : null,
      website: field('Website'),
      status: field('Status'),
      coverPhoto: field('coverPhoto'),
      // Native orgs run on DD; everything else is observed from public records.
      category: type === 'Community Group' || type === 'DD Government' ? 'community' : 'government',
      jurisdiction: jur('Jurisdiction_Name'),
      city: cityLike ? jur('Jurisdiction_Name') : null,
      region: jur('State_Province'),
      country: jur('Country_Name'),
      countryCode: jur('Country_Code'),
    } as OrgSummary;
  });
  return { orgs };
}
