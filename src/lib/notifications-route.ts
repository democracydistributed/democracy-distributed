import { NextRequest, NextResponse } from 'next/server';
import { getWriteIdentity, ReauthRequired } from '@/lib/corteza-write';
import type { Member } from '@/lib/notifications-server';

// Shared by the notification routes: signed-in members only, never cached. A visitor who isn't
// signed in is refused; nothing is ever read for them with the anonymous service account.

const headers = { 'cache-control': 'no-store' };

const fail = (error: string, status: number, extra?: Record<string, unknown>) => NextResponse.json({ ok: false, error, ...extra }, { status, headers });

export async function asMember(req: NextRequest, what: string, run: (member: Member) => Promise<object | null>): Promise<NextResponse> {
  try {
    const identity = await getWriteIdentity(req);
    if (identity.kind !== 'member' || !identity.userId) return fail('Please sign in to see your notifications.', 401);
    const body = await run(identity as Member);
    return body ? NextResponse.json({ ok: true, ...body }, { headers }) : fail('That notification no longer exists.', 404);
  } catch (e) {
    if (e instanceof ReauthRequired) return fail(e.message, 401, { reauth: true });
    console.error(`[api/notifications] ${what} failed:`, e);
    return fail('Something went wrong, please try again.', 502);
  }
}
