import { NextRequest, NextResponse } from 'next/server';
import { loadSankey } from '@/lib/sankey-server';

// The org page's money-flow chart, read from Corteza's REST API (see src/lib/sankey-server.ts).
// Used when the chart loads in the browser; server-rendered pages call loadSankey directly.

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const orgId = (req.nextUrl.searchParams.get('orgId') ?? '').trim();
  if (!/^\d{1,20}$/.test(orgId)) return NextResponse.json({ error: 'Unknown organization' }, { status: 400 });

  const data = await loadSankey(orgId).catch((e) => {
    console.error('[api/sankey] read failed:', e);
    return null;
  });
  if (!data) return NextResponse.json({ error: 'Could not load financial data' }, { status: 502 });

  // Same rule as the gateway proxy: the browser never caches this on its own.
  return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } });
}
