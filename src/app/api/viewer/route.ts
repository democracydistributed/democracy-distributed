import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { getWriteIdentity } from '@/lib/corteza-write';

// The only route that renews a member's login; the browser calls it one at a time.
// Who the browser should show as signed in. Unlike /api/auth/session, which only looks at the
// website's login cookie, this also checks the Corteza login behind it (renewing it if due, and
// ending the website login if it can't be renewed). Never includes a token.

export const dynamic = 'force-dynamic';

const headers = { 'cache-control': 'no-store' };

export async function GET(req: NextRequest) {
  try {
    const identity = await getWriteIdentity(req, { renew: true });
    const user = identity.kind === 'member' ? (await auth())?.user : null;
    return NextResponse.json({ user: user ? { name: user.name ?? null, email: user.email ?? null } : null }, { headers });
  } catch (e) {
    console.error('[api/viewer] failed:', e);
    return NextResponse.json({ user: null }, { status: 502, headers });
  }
}
