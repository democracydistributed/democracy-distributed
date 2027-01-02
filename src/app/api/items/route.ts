import { NextRequest, NextResponse } from 'next/server';
import { loadOrgItems } from '@/lib/items-server';

// The org page's Proposals tab: every one of the org's Items, read from Corteza's REST API
// (see src/lib/items-server.ts).

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const orgId = (req.nextUrl.searchParams.get('orgId') ?? '').trim();
  if (!/^\d{1,20}$/.test(orgId)) return NextResponse.json({ error: 'Unknown organization' }, { status: 400 });

  const data = await loadOrgItems(orgId).catch((e) => {
    console.error('[api/items] item read failed:', e);
    return null;
  });
  if (!data) return NextResponse.json({ error: 'Could not load proposals' }, { status: 502 });

  // Same rule as the gateway proxy: the browser never caches this on its own.
  return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } });
}
