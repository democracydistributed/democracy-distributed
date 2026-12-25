// /sitemaps/orgs.xml and /sitemaps/records-N.xml, listed by /sitemap.xml.
//
// What is kept, and for how long (all in Next's data cache, shared by every
// Vercel instance):
// - The org ID list from the gateway's /orgs: one entry for all 21 files, kept
//   for a day. /orgs is slow (about 40 s), so it must not run once per file.
// - Each records file's URL list, keyed by the org IDs it covers, kept for a day.
// After a day the old entry is still served while a new one is built in the
// background; if that build fails, the old entry stays, so a failed build never
// saves a short list. See src/lib/sitemap.ts for why the files are split up.
//
// Both caches are top-level unstable_cache calls made one after the other here.
// They must not be nested: in Next 14, a cached call (or a fetch) made inside
// another unstable_cache callback is not cached, which is how an earlier
// version ended up fetching /orgs once per file.
//
// Concurrent first requests on the same server instance share one build in
// progress (inFlight below), so a crawler hitting a file several times at once
// does not multiply the Corteza calls. Separate Vercel instances can still each
// build once; the CDN header below makes that rare after the first success.
//
// Why the route is dynamic (Dec 2026): records files read project IDs through
// Corteza's REST API (src/lib/projects-server.ts) with no-store fetches, which
// Next refuses inside a statically cached route; the files returned HTTP 500.
import { unstable_cache } from 'next/cache';
import { SITE_URL } from '@/lib/site';
import {
  ORGS_FILE,
  RECORD_FILE_COUNT,
  SITEMAP_REVALIDATE_SECONDS,
  XML_HEADERS,
  fetchSitemapOrgIds,
  orgIdsForFile,
  orgUrlsFromIds,
  recordUrlsForOrgs,
  urlsetXml,
} from '@/lib/sitemap';

export const dynamic = 'force-dynamic';

const STATIC_PAGES = ['', '/browse', '/about', '/contribute'];

const CACHE_OPTIONS = { revalidate: SITEMAP_REVALIDATE_SECONDS, tags: ['sitemap'] };

const cachedOrgIds = unstable_cache(() => fetchSitemapOrgIds(), ['sitemap-org-ids'], CACHE_OPTIONS);
const cachedRecordUrls = unstable_cache((orgIds: string[]) => recordUrlsForOrgs(orgIds), ['sitemap-record-urls'], CACHE_OPTIONS);

/** Builds in progress on this instance, by file name. Requests for the same file share one. */
const inFlight = new Map<string, Promise<string[]>>();

function shared(key: string, build: () => Promise<string[]>): Promise<string[]> {
  let p = inFlight.get(key);
  if (!p) {
    p = build().finally(() => inFlight.delete(key));
    inFlight.set(key, p);
  }
  return p;
}

/** Let Vercel's edge answer repeat requests for an hour, and serve a stale copy while it refreshes. */
const HEADERS = {
  ...XML_HEADERS,
  'Cache-Control': `public, s-maxage=3600, stale-while-revalidate=${SITEMAP_REVALIDATE_SECONDS}`,
};

export async function GET(_req: Request, { params }: { params: { file: string } }) {
  const { file } = params;

  if (file === ORGS_FILE) {
    const orgs = await shared(file, async () => orgUrlsFromIds(await cachedOrgIds()));
    return new Response(urlsetXml([...STATIC_PAGES.map((p) => `${SITE_URL}${p}`), ...orgs]), { headers: HEADERS });
  }

  const match = /^records-(\d+)\.xml$/.exec(file);
  const n = match ? Number(match[1]) : -1;
  if (n < 0 || n >= RECORD_FILE_COUNT) {
    return new Response('Not found', { status: 404 });
  }

  const urls = await shared(file, async () => cachedRecordUrls(orgIdsForFile(await cachedOrgIds(), n)));
  return new Response(urlsetXml(urls), { headers: HEADERS });
}
