// /sitemap.xml: an index of the sitemap files. It makes no gateway calls, so it
// is built once at deploy time and is always cheap. See src/lib/sitemap.ts.
import { SITE_URL } from '@/lib/site';
import { XML_HEADERS, sitemapFileNames, sitemapIndexXml } from '@/lib/sitemap';

export const dynamic = 'force-static';

// Static pages are always listed in the orgs file, so this index only names files.
export function GET() {
  const fileUrls = sitemapFileNames().map((name) => `${SITE_URL}/sitemaps/${name}`);
  return new Response(sitemapIndexXml(fileUrls), { headers: XML_HEADERS });
}
