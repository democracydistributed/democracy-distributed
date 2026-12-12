import { NextRequest, NextResponse } from 'next/server';
import { createRecord, getAnonymousUserId, getWriteIdentity, recordExists, ReauthRequired, type RecordValue } from '@/lib/corteza-write';
import { COMMENTS_MODULE_ID, findSuggestionComments, hasOneTarget, parseCommentText } from '@/lib/comments-server';
import { memberLabel } from '@/lib/creator-label';
import { SUGGESTION_MODULE_ID } from '@/lib/votes-server';

// Comments on a suggestion. Runs as the visitor's own identity (a member, or the anonymous
// service account), so Corteza records the real author and applies its own permissions.

export const dynamic = 'force-dynamic';

const headers = { 'cache-control': 'no-store' };

function fail(error: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ ok: false, error, ...extra }, { status, headers });
}

export async function GET(req: NextRequest) {
  const suggestionId = (req.nextUrl.searchParams.get('suggestionId') ?? '').trim();
  if (!/^\d{1,20}$/.test(suggestionId)) return fail('Unknown suggestion', 400);

  try {
    const identity = await getWriteIdentity(req);
    const [records, anonUserId] = await Promise.all([findSuggestionComments(identity, suggestionId), getAnonymousUserId()]);
    const myId = identity.kind === 'member' ? identity.userId : undefined;

    // One name lookup per distinct person.
    const labels = new Map<string, Promise<string>>();
    const labelFor = (userId: string) => {
      if (!labels.has(userId)) labels.set(userId, memberLabel(identity, userId));
      return labels.get(userId)!;
    };

    const comments = await Promise.all(
      records.map(async (r) => {
        // Made by the anonymous account, or with no owner at all: no person to name.
        const anonymous = !r.createdBy || r.createdBy === '0' || r.createdBy === anonUserId;
        const member = identity.kind === 'member';
        return {
          id: r.recordID,
          text: r.values.Comment ?? '',
          author: anonymous ? 'Anonymous' : await labelFor(r.createdBy),
          anonymous,
          mine: !anonymous && r.createdBy === myId,
          // Corteza says who may change what: the author, or an admin. Signed-out visitors all
          // share one account, so they never get these, whatever that account is allowed to do.
          canEdit: member && r.canUpdate,
          canDelete: member && r.canDelete,
          createdAt: r.createdAt,
          edited: !!r.updatedAt,
          parentId: r.values.parent_comment || null,
        };
      }),
    );
    const viewer = { name: myId ? await labelFor(myId) : null };
    return NextResponse.json({ comments, viewer }, { headers });
  } catch (e) {
    if (e instanceof ReauthRequired) return fail(e.message, 401, { reauth: true });
    console.error('[api/comments] list failed:', e);
    return fail('Could not load the comments, please try again.', 502);
  }
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail('Invalid request body', 400);
  }

  // Allow-list: only the suggestion's ID and the text are saved.
  const suggestionId = typeof body.suggestionId === 'string' ? body.suggestionId.trim() : '';
  if (!/^\d{1,20}$/.test(suggestionId)) return fail('Unknown suggestion', 400);
  const parsed = parseCommentText(body.text);
  if ('error' in parsed) return fail(parsed.error, 400);

  try {
    const identity = await getWriteIdentity(req);
    if (body.asMember === true && identity.kind !== 'member') {
      return fail('Your login has expired, please log in again.', 401, { reauth: true });
    }
    if (!(await recordExists(identity, SUGGESTION_MODULE_ID, suggestionId))) return fail('Unknown suggestion', 404);

    const values: RecordValue[] = [
      { name: 'Comment', value: parsed.text },
      { name: 'related_suggestion', value: suggestionId },
    ];
    if (!hasOneTarget(Object.fromEntries(values.map((v) => [v.name, v.value])))) return fail('A comment needs exactly one target.', 400);

    const id = await createRecord(identity, COMMENTS_MODULE_ID, values);
    return NextResponse.json({ ok: true, id }, { headers });
  } catch (e) {
    if (e instanceof ReauthRequired) return fail(e.message, 401, { reauth: true });
    console.error('[api/comments] create failed:', e);
    return fail('Could not post your comment, please try again.', 502);
  }
}
