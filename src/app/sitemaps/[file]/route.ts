// /sitemaps/orgs.xml and /sitemaps/records-N.xml, listed by /sitemap.xml.
//
// Each file's list of URLs is built when first asked for and kept for a day in
// Next's data cache (unstable_cache). When a day has passed, the old list is
// still served while a new one is built in the background; if that build fails,
// the old list stays. So a failed build never saves a short list. See
// src/lib/sitemap.ts for why the files are split up this way.
//
// Why the route itself is dynamic (Dec 2026): records files read project IDs
// through Corteza's REST API (src/lib/projects-server.ts), and those reads are
// "no-store" fetches. Next refuses a no-store fetch inside a statically cached
// route (revalidate = 86400) and the file returned HTTP 500. Rendering the route
// on request and caching the URL lists with unstable_cache keeps the same
// once-a-day load on Corteza without that conflict. The response also carries a
// CDN cache header, so repeat requests are answered by Vercel's edge.
import { unstable_cache } from 'next/cache';
import { SITE_URL } from '@/lib/site';
import {
  ORGS_FILE,
  RECORD_FILE_COUNT,
  SITEMAP_REVALIDATE_SECONDS,
  XML_HEADERS,
  orgUrls,
  recordUrlsForFile,
  urlsetXml,
} from '@/lib/sitemap';

export const dynamic = 'force-dynamic';

const STATIC_PAGES = ['', '/browse', '/about', '/contribute'];

const CACHE_OPTIONS = { revalidate: SITEMAP_REVALIDATE_SECONDS, tags: ['sitemap'] };

const cachedOrgUrls = unstable_cache(() => orgUrls(), ['sitemap-org-urls'], CACHE_OPTIONS);
const cachedRecordUrls = unstable_cache((n: number) => recordUrlsForFile(n), ['sitemap-record-urls'], CACHE_OPTIONS);

/** Let Vercel's edge answer repeat requests for an hour, and serve a stale copy while it refreshes. */
const HEADERS = {
  ...XML_HEADERS,
  'Cache-Control': `public, s-maxage=3600, stale-while-revalidate=${SITEMAP_REVALIDATE_SECONDS}`,
};

export async function GET(_req: Request, { params }: { params: { file: string } }) {
  const { file } = params;

  if (file === ORGS_FILE) {
    const urls = [...STATIC_PAGES.map((p) => `${SITE_URL}${p}`), ...(await cachedOrgUrls())];
    return new Response(urlsetXml(urls), { headers: HEADERS });
  }

  const match = /^records-(\d+)\.xml$/.exec(file);
  const n = match ? Number(match[1]) : -1;
  if (n < 0 || n >= RECORD_FILE_COUNT) {
    return new Response('Not found', { status: 404 });
  }

  const urls = await cachedRecordUrls(n);
  return new Response(urlsetXml(urls), { headers: HEADERS });
}
