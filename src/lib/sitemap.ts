// Sitemap building blocks, shared by /sitemap.xml (the index) and
// /sitemaps/[file] (the files it lists).
//
// Why it is built this way (Dec 2026 outage): the old single sitemap.ts called
// /orgs and then /items and /projects for every org at the same moment, about
// 1,000 gateway calls at once. Each time a crawler asked for it, Corteza's
// database ran out of connections and the whole site hung for minutes.
//
// Now:
// - /sitemap.xml is a fixed list of files and makes no data calls, so builds
//   and deploys never touch the gateway for it.
// - Each listed file is built only when first requested. The route
//   (src/app/sitemaps/[file]/route.ts) keeps two things for a day in Next's
//   data cache: the org ID list from /orgs (one entry shared by every file, so
//   /orgs is fetched about once a day) and each file's URL list. Both are
//   cached by top-level unstable_cache calls in the route, not here: a cached
//   call made inside another one is not cached in Next 14.
// - Concurrent first requests on one server instance share one build.
// - Records are fetched a couple of orgs at a time, never all at once.
// - Any failed call fails the whole file, so a short list is never saved.
//   Next keeps serving the last good copy and tries again on a later request.
import { loadOrgProjectIds } from './projects-server';
import { SITE_URL } from './site';
import type { ItemsResponse, OrgsResponse } from './types';

const GATEWAY = 'https://app.democracydistributed.com/api/gateway';

/** How long a sitemap file and its gateway data are kept, in seconds (1 day). */
export const SITEMAP_REVALIDATE_SECONDS = 86400;

/** Orgs' items and projects are split across this many files. */
export const RECORD_FILE_COUNT = 20;

/** How many orgs' records one file fetches at the same time. */
const ORGS_AT_A_TIME = 2;

export const ORGS_FILE = 'orgs.xml';

export function recordFileName(n: number): string {
  return `records-${n}.xml`;
}

/** Every file the index lists, in order. */
export function sitemapFileNames(): string[] {
  return [ORGS_FILE, ...Array.from({ length: RECORD_FILE_COUNT }, (_, n) => recordFileName(n))];
}

/** Gateway GET. Throws on any failure. Caching is done by the route (see the note at the top). */
async function gatewayGet<T>(path: string): Promise<T> {
  const res = await fetch(`${GATEWAY}${path}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Gateway ${path} answered HTTP ${res.status}`);
  const raw = await res.json();
  return (typeof raw === 'string' ? JSON.parse(raw) : raw) as T;
}

/** All org IDs from /orgs, in the order the gateway returns them. */
export async function fetchSitemapOrgIds(): Promise<string[]> {
  const data = await gatewayGet<OrgsResponse | OrgsResponse['orgs']>('/orgs');
  const orgs = Array.isArray(data) ? data : data?.orgs;
  if (!Array.isArray(orgs)) throw new Error('Gateway /orgs: unexpected response shape');
  return orgs.map((o) => o.orgId || o.id).filter((id): id is string => Boolean(id));
}

/** Item and project page URLs for one org. */
async function recordUrlsForOrg(orgId: string): Promise<string[]> {
  const q = `?orgId=${encodeURIComponent(orgId)}`;
  // One org at a time per slot: items first, then projects, so each slot holds
  // at most one call. Project IDs come straight from Corteza's REST API (no
  // gateway workflow); this file is itself kept for a day, so that read runs
  // about once a day per org.
  const items = await gatewayGet<ItemsResponse>(`/items${q}`);
  const projectIds = await loadOrgProjectIds(orgId);
  if (!Array.isArray(items?.items)) throw new Error(`Gateway /items${q}: unexpected response shape`);
  return [
    ...items.items.filter((i) => i.itemId).map((i) => `${SITE_URL}/item/${i.itemId}`),
    ...projectIds.map((id) => `${SITE_URL}/project/${id}`),
  ];
}

/** Runs fn over values with at most `limit` running at once; keeps input order. */
async function mapLimited<T, R>(values: T[], limit: number, fn: (v: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(values.length);
  let next = 0;
  async function worker() {
    while (next < values.length) {
      const i = next++;
      results[i] = await fn(values[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, values.length) }, worker));
  return results;
}

/** The orgs whose records go in records file n: every RECORD_FILE_COUNT-th org, so each file gets a similar share. */
export function orgIdsForFile(orgIds: string[], n: number): string[] {
  return orgIds.filter((_, i) => i % RECORD_FILE_COUNT === n);
}

/** Item and project URLs for the given orgs, a couple of orgs at a time. */
export async function recordUrlsForOrgs(orgIds: string[]): Promise<string[]> {
  const perOrg = await mapLimited(orgIds, ORGS_AT_A_TIME, recordUrlsForOrg);
  return perOrg.flat();
}

export function orgUrlsFromIds(orgIds: string[]): string[] {
  return orgIds.map((id) => `${SITE_URL}/org/${id}`);
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function urlsetXml(urls: string[]): string {
  const body = urls.map((u) => `  <url><loc>${escapeXml(u)}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

export function sitemapIndexXml(fileUrls: string[]): string {
  const body = fileUrls.map((u) => `  <sitemap><loc>${escapeXml(u)}</loc></sitemap>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</sitemapindex>\n`;
}

export const XML_HEADERS = { 'Content-Type': 'application/xml; charset=utf-8' };
