// /sitemaps/orgs.xml and /sitemaps/records-N.xml, listed by /sitemap.xml.
// Each file is built on its first request (never at build time) and then kept
// for a day. A failed build throws, so Next keeps the last good copy instead of
// saving a short list. See src/lib/sitemap.ts for why.
import { SITE_URL } from '@/lib/site';
import {
  ORGS_FILE,
  RECORD_FILE_COUNT,
  XML_HEADERS,
  orgUrls,
  recordUrlsForFile,
  urlsetXml,
} from '@/lib/sitemap';

// Keep in step with SITEMAP_REVALIDATE_SECONDS (route segment config must be a literal).
export const revalidate = 86400;
export const dynamicParams = true;

// Nothing is built at deploy time: each file is made when first asked for.
export function generateStaticParams() {
  return [];
}

const STATIC_PAGES = ['', '/browse', '/about', '/contribute'];

export async function GET(_req: Request, { params }: { params: { file: string } }) {
  const { file } = params;

  if (file === ORGS_FILE) {
    const urls = [...STATIC_PAGES.map((p) => `${SITE_URL}${p}`), ...(await orgUrls())];
    return new Response(urlsetXml(urls), { headers: XML_HEADERS });
  }

  const match = /^records-(\d+)\.xml$/.exec(file);
  const n = match ? Number(match[1]) : -1;
  if (n < 0 || n >= RECORD_FILE_COUNT) {
    return new Response('Not found', { status: 404 });
  }

  const urls = await recordUrlsForFile(n);
  return new Response(urlsetXml(urls), { headers: XML_HEADERS });
}
