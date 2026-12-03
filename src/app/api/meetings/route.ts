import { NextRequest, NextResponse } from 'next/server';
import { createRecord, getWriteIdentity, recordExists, ReauthRequired, type RecordValue } from '@/lib/corteza-write';

// Schedules a new Meeting for an org. Members only: a visitor who isn't signed in is
// turned away here, and Corteza's own record permissions decide which members may create one.

export const dynamic = 'force-dynamic';

const ORGANIZATION_MODULE_ID = '387847963242790913';
const MEETING_MODULE_ID = '404424858680688641';

const fail = (error: string, status: number, extra?: Record<string, unknown>) =>
  NextResponse.json({ ok: false, error, ...extra }, { status, headers: { 'cache-control': 'no-store' } });

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail('Invalid request body', 400);
  }

  // Allow-list: only these fields are read from the request.
  const orgId = typeof body.orgId === 'string' ? body.orgId.trim() : '';
  const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
  const location = typeof body.location === 'string' ? body.location.trim() : '';
  const startRaw = typeof body.start === 'string' ? body.start : '';
  const start = Date.parse(startRaw);

  if (!/^\d{1,20}$/.test(orgId)) return fail('Unknown organization', 400);
  if (!subject) return fail('Please give the meeting a name.', 400);
  if (subject.length > 200) return fail('Please keep the name under 200 characters.', 400);
  if (location.length > 200) return fail('Please keep the location under 200 characters.', 400);
  if (Number.isNaN(start)) return fail('Please choose a date and time.', 400);
  const endRaw = typeof body.end === 'string' ? body.end : '';
  const end = endRaw ? Date.parse(endRaw) : null;
  if (end !== null && (Number.isNaN(end) || end <= start)) return fail('The end time needs to be after the start time.', 400);

  try {
    const identity = await getWriteIdentity(req);
    if (identity.kind !== 'member') return fail('Sign in to schedule a meeting.', 401, { reauth: true });
    if (!(await recordExists(identity, ORGANIZATION_MODULE_ID, orgId))) return fail('Unknown organization', 400);

    const values: RecordValue[] = [
      { name: 'Subject', value: subject },
      { name: 'StartDateTime', value: new Date(start).toISOString() },
      { name: 'Organization', value: orgId },
    ];
    if (end !== null) values.push({ name: 'EndDateTime', value: new Date(end).toISOString() });
    if (location) values.push({ name: 'Location', value: location });

    const id = await createRecord(identity, MEETING_MODULE_ID, values);
    return NextResponse.json({ ok: true, id }, { headers: { 'cache-control': 'no-store' } });
  } catch (e) {
    if (e instanceof ReauthRequired) return fail(e.message, 401, { reauth: true });
    console.error('[api/meetings] create failed:', e);
    return fail('Could not create the meeting. You may not have permission to schedule meetings here.', 502);
  }
}
