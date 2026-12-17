import { NextResponse } from 'next/server';
import { getAnonymousToken } from '@/lib/corteza-write';
import { getBiddingSummaries } from '@/lib/bidding-server';

// The one-line bidding summary for project cards, keyed by project ID. Public figures only,
// read with the anonymous integration account and kept for a minute on the server.

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const map = await getBiddingSummaries({ kind: 'anonymous', token: await getAnonymousToken() });
    return NextResponse.json({ summaries: map }, { headers: { 'cache-control': 'no-store' } });
  } catch (e) {
    console.error('[api/bidding/summary] read failed:', e);
    return NextResponse.json({ error: 'Could not load bidding summaries' }, { status: 502, headers: { 'cache-control': 'no-store' } });
  }
}
