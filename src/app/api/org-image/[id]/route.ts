import { NextRequest, NextResponse } from 'next/server';
import { fetchOrgServer, fetchOrgsServer } from '@/lib/server-api';
import { serveAttachmentImage } from '@/lib/attachment-image';

// Serves an org's logo (its coverPhoto, a Corteza File-field attachment) to anyone, through
// the shared helper in src/lib/attachment-image.ts (anonymous account, images only).
//
// Only org logos. Before serving, the ID must be the coverPhoto of an org in the public
// /orgs list. The org page may also name its org (?org=<orgId>): then an ID that is that
// org's coverPhoto in /org is served too, so an org that isn't listed still shows its
// logo. Anything else gets the same 404 as a missing picture, so this route can't be used
// to fetch other Corteza pictures by their attachment ID. /api/item-image guards proposal
// pictures the same way.

export const dynamic = 'force-dynamic';

const LOGO_SET_TTL_MS = 5 * 60 * 1000;

let logoSet: { ids: Set<string>; at: number } | null = null;
let logoSetLoading: Promise<Set<string>> | null = null;

// The browse page asks for many logos at once, and gateway caching is off by default, so
// the set of logo IDs is kept in memory for 5 minutes, and requests that arrive while it
// loads share one /orgs call. A failed load is never kept, so the next request retries.
async function listedLogoIds(): Promise<Set<string>> {
  if (logoSet && Date.now() - logoSet.at < LOGO_SET_TTL_MS) return logoSet.ids;
  if (!logoSetLoading) {
    logoSetLoading = fetchOrgsServer()
      .then(({ orgs }) => {
        const ids = new Set<string>();
        for (const o of orgs ?? []) if (o?.coverPhoto) ids.add(String(o.coverPhoto));
        logoSet = { ids, at: Date.now() };
        return ids;
      })
      .finally(() => {
        logoSetLoading = null;
      });
  }
  return logoSetLoading;
}

async function isOrgLogo(id: string, orgId: string | null): Promise<boolean> {
  // If /orgs fails, fall back to the last good set (if any) rather than to no logos.
  const listed = await listedLogoIds().catch(() => logoSet?.ids ?? null);
  if (listed?.has(id)) return true;
  if (!orgId || !/^[\w-]{1,100}$/.test(orgId)) return false;
  const org = await fetchOrgServer(orgId).catch(() => null);
  return !!org?.coverPhoto && String(org.coverPhoto) === id;
}

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const id = params.id;
  if (!/^\d{1,20}$/.test(id)) return new NextResponse('Not found', { status: 404 });
  if (!(await isOrgLogo(id, req.nextUrl.searchParams.get('org')))) {
    return new NextResponse('Not found', { status: 404 });
  }

  // Attachment IDs are immutable (a new upload gets a new ID), so cache hard.
  // max-age is the browser; s-maxage lets Vercel's CDN keep a shared copy too.
  return serveAttachmentImage(id, 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800');
}
