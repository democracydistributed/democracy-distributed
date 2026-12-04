import { NextRequest, NextResponse } from 'next/server';
import { getWriteIdentity, ReauthRequired } from '@/lib/corteza-write';
import { loadDepartments } from '@/lib/suggestion-departments';

// The org's top-level teams, for the "+ Add team" picker on a suggestion with no team.
// Names and IDs only.

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const orgId = (req.nextUrl.searchParams.get('orgId') ?? '').trim();
  if (!/^\d{1,20}$/.test(orgId)) return NextResponse.json({ ok: false, error: 'Unknown organization' }, { status: 400 });
  try {
    const identity = await getWriteIdentity(req);
    const teams = (await loadDepartments(identity, orgId))
      .filter((d) => !d.parentId)
      .map((d) => ({ id: d.id, name: d.name }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return NextResponse.json({ ok: true, teams }, { headers: { 'cache-control': 'no-store' } });
  } catch (e) {
    if (e instanceof ReauthRequired) return NextResponse.json({ ok: false, error: e.message, reauth: true }, { status: 401 });
    console.error('[api/suggestions/teams] failed:', e);
    return NextResponse.json({ ok: false, error: 'Something went wrong, please try again.' }, { status: 502 });
  }
}
