import { NextRequest, NextResponse } from 'next/server';
import { getAnonymousToken, getWriteIdentity, ReauthRequired, type WriteIdentity } from '@/lib/corteza-write';
import { getProjectBidding, isBidAdmin } from '@/lib/bidding-server';

// One project's bidding: its procurement requests and their bids, read only.
// Hidden bids are left out for everyone except an admin (Corteza decides who is one).
// Not a gateway workflow: what comes back depends on who is asking.

export const dynamic = 'force-dynamic';

const headers = { 'cache-control': 'no-store' };

export async function GET(req: NextRequest) {
  const projectId = (req.nextUrl.searchParams.get('projectId') ?? '').trim();
  if (!/^\d{1,20}$/.test(projectId)) return NextResponse.json({ error: 'Unknown project' }, { status: 400, headers });

  try {
    // A signed-in member's login may have lapsed; this is public data, so read it as a visitor
    // would rather than failing the whole page.
    let identity: WriteIdentity;
    try {
      identity = await getWriteIdentity(req);
    } catch (e) {
      if (!(e instanceof ReauthRequired)) throw e;
      identity = { kind: 'anonymous', token: await getAnonymousToken() };
    }
    const admin = await isBidAdmin(identity).catch(() => false);
    const requests = await getProjectBidding(identity, projectId, admin);
    return NextResponse.json({ requests }, { headers });
  } catch (e) {
    console.error('[api/bidding] read failed:', e);
    return NextResponse.json({ error: 'Could not load bidding information' }, { status: 502, headers });
  }
}
