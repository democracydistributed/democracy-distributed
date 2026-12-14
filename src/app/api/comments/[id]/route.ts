import { NextRequest, NextResponse } from 'next/server';
import { deleteRecord, getWriteIdentity, readFullRecord, ReauthRequired, updateRecord } from '@/lib/corteza-write';
import { COMMENTS_MODULE_ID, hasOneTarget, parseCommentText, TARGETS } from '@/lib/comments-server';

// Editing and deleting a comment. Signed-in members only: anonymous visitors share one
// Corteza account, so they must never be able to change anything written through it.
// Who else may (the author, or an admin) is Corteza's decision, made with the member's own token.

export const dynamic = 'force-dynamic';

const headers = { 'cache-control': 'no-store' };

function fail(error: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ ok: false, error, ...extra }, { status, headers });
}

type Params = { params: Promise<{ id: string }> };

/** The member's identity and the comment, or the response that refuses the request. */
async function open(req: NextRequest, id: string) {
  const identity = await getWriteIdentity(req);
  if (identity.kind !== 'member') return fail('Please sign in to change a comment.', 401, { reauth: true });
  const record = await readFullRecord(identity, COMMENTS_MODULE_ID, id);
  // Only comments on things the app shows can be changed from here.
  if (!record || !Object.values(TARGETS).some((t) => !!record.values[t.field])) return fail('That comment no longer exists.', 404);
  return { identity, record };
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const { id } = await params;
  if (!/^\d{1,20}$/.test(id)) return fail('Unknown comment', 400);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail('Invalid request body', 400);
  }
  const parsed = parseCommentText(body.text);
  if ('error' in parsed) return fail(parsed.error, 400);

  try {
    const found = await open(req, id);
    if (found instanceof NextResponse) return found;
    const { identity, record } = found;
    if (!record.canUpdate) return fail('You can only edit your own comments.', 403);
    if (!hasOneTarget(record.values)) return fail('This comment is linked to more than one thing, so it can’t be edited here.', 409);

    // updateRecord replaces every value, so send back what the record already has.
    // All values, so a comment that tags several people keeps every tag.
    const values = [...record.allValues.filter((v) => v.name !== 'Comment' && !!v.value), { name: 'Comment', value: parsed.text }];
    await updateRecord(identity, COMMENTS_MODULE_ID, id, values);
    return NextResponse.json({ ok: true }, { headers });
  } catch (e) {
    if (e instanceof ReauthRequired) return fail(e.message, 401, { reauth: true });
    console.error('[api/comments/:id] edit failed:', e);
    return fail('Could not save your change, please try again.', 502);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const { id } = await params;
  if (!/^\d{1,20}$/.test(id)) return fail('Unknown comment', 400);

  try {
    const found = await open(req, id);
    if (found instanceof NextResponse) return found;
    const { identity, record } = found;
    if (!record.canDelete) return fail('You can only delete your own comments.', 403);
    await deleteRecord(identity, COMMENTS_MODULE_ID, id);
    return NextResponse.json({ ok: true }, { headers });
  } catch (e) {
    if (e instanceof ReauthRequired) return fail(e.message, 401, { reauth: true });
    console.error('[api/comments/:id] delete failed:', e);
    return fail('Could not delete the comment, please try again.', 502);
  }
}
