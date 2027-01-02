import { NextResponse } from 'next/server';
import { loadOrgs } from '@/lib/orgs-server';

// The Browse page's list of public organizations, read from Corteza's REST API
// (see src/lib/orgs-server.ts).

export const dynamic = 'force-dynamic';

export async function GET() {
  const data = await loadOrgs().catch((e) => {
    console.error('[api/orgs] organization read failed:', e);
    return null;
  });
  if (!data) return NextResponse.json({ error: 'Could not load organizations' }, { status: 502 });

  // Same rule as the gateway proxy: the browser never caches this on its own.
  return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } });
}
