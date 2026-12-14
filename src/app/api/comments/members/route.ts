import { NextRequest, NextResponse } from 'next/server';
import { getWriteIdentity, ReauthRequired } from '@/lib/corteza-write';
import { listMembers } from '@/lib/members-server';

// Who can be @tagged in a comment: ID and public handle only. Signed-in members only.

export const dynamic = 'force-dynamic';

const headers = { 'cache-control': 'no-store' };

export async function GET(req: NextRequest) {
  try {
    const identity = await getWriteIdentity(req);
    if (identity.kind !== 'member') return NextResponse.json({ ok: false, error: 'Please sign in to tag people.' }, { status: 401, headers });
    const members = (await listMembers(identity)).filter((m) => m.id !== identity.userId);
    return NextResponse.json({ members }, { headers });
  } catch (e) {
    if (e instanceof ReauthRequired) return NextResponse.json({ ok: false, error: e.message, reauth: true }, { status: 401, headers });
    console.error('[api/comments/members] list failed:', e);
    return NextResponse.json({ ok: false, error: 'Could not load the members.' }, { status: 502, headers });
  }
}
