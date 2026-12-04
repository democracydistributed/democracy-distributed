import { NextRequest, NextResponse } from 'next/server';
import { getWriteIdentity, readRecord, ReauthRequired, updateRecord } from '@/lib/corteza-write';
import { SUGGESTION_MODULE_ID } from '@/lib/votes-server';
import { loadDepartments } from '@/lib/suggestion-departments';

// "+ Add team": anyone, logged in or not, can fill in a suggestion's team when the automatic
// guess left it blank (wiki-style). It only ever fills a blank, never changes a team that is
// already set, and the team must be one of the suggestion's own org's top-level teams.

export const dynamic = 'force-dynamic';

function fail(error: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ ok: false, error, ...extra }, { status, headers: { 'cache-control': 'no-store' } });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,20}$/.test(id)) return fail('Unknown suggestion', 400);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail('Invalid request body', 400);
  }
  // Allow-list: the only thing read from the body is the team's record ID.
  const teamId = typeof body.teamId === 'string' ? body.teamId.trim() : '';
  if (!/^\d{1,20}$/.test(teamId)) return fail('Unknown team', 400);

  try {
    const identity = await getWriteIdentity(req);
    const current = await readRecord(identity, SUGGESTION_MODULE_ID, id);
    if (!current) return fail('Unknown suggestion', 404);

    // Someone else got there first (or the guess landed after all): keep theirs.
    if (current.Department) {
      const taken = (await loadDepartments(identity, current.Organization)).find((d) => d.id === current.Department);
      return fail('This suggestion already has a team.', 409, { department: taken?.name ?? null, departmentId: current.Department });
    }

    const team = (await loadDepartments(identity, current.Organization)).find((d) => d.id === teamId && !d.parentId);
    if (!team) return fail('That team does not belong to this organization.', 400);

    // updateRecord replaces every value, so send back what the record already has.
    const values = Object.entries(current)
      .filter(([name, value]) => name !== 'Department' && value !== undefined && value !== null && value !== '')
      .map(([name, value]) => ({ name, value }));
    values.push({ name: 'Department', value: team.id });
    await updateRecord(identity, SUGGESTION_MODULE_ID, id, values);

    return NextResponse.json({ ok: true, department: team.name, departmentId: team.id }, { headers: { 'cache-control': 'no-store' } });
  } catch (e) {
    if (e instanceof ReauthRequired) return fail(e.message, 401, { reauth: true });
    console.error('[api/suggestions/:id] set team failed:', e);
    return fail('Could not save the team, please try again.', 502);
  }
}
