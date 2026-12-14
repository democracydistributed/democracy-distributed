import { NextRequest, NextResponse } from 'next/server';
import { createRecord, getAnonymousUserId, getWriteIdentity, recordExists, ReauthRequired, type RecordValue, type WriteIdentity } from '@/lib/corteza-write';
import { COMMENTS_MODULE_ID, findSuggestionComments, hasOneTarget, parseCommentText } from '@/lib/comments-server';
import { memberLabel } from '@/lib/creator-label';
import { listMembers } from '@/lib/members-server';
import { isMentioned, MAX_MENTIONS } from '@/lib/mentions';
import { SUGGESTION_MODULE_ID } from '@/lib/votes-server';

// Comments on a suggestion. Runs as the visitor's own identity (a member, or the anonymous
// service account), so Corteza records the real author and applies its own permissions.

export const dynamic = 'force-dynamic';

const headers = { 'cache-control': 'no-store' };

function fail(error: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ ok: false, error, ...extra }, { status, headers });
}

/** The IDs to save as mentions: real members, each once, never the commenter, and only
 *  those whose @Name is still in the text. Whatever the browser sent is checked here. */
async function mentionIds(identity: WriteIdentity, raw: unknown, text: string): Promise<string[]> {
  if (!Array.isArray(raw) || !raw.length) return [];
  const wanted = new Set(raw.filter((id): id is string => typeof id === 'string'));
  const members = await listMembers(identity);
  const me = identity.kind === 'member' ? identity.userId : undefined;
  return members
    .filter((m) => wanted.has(m.id) && m.id !== me && isMentioned(text, m.name))
    .map((m) => m.id)
    .slice(0, MAX_MENTIONS);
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
        const tagged = anonymous ? [] : r.allValues.filter((v) => v.name === 'mentions' && /^\d{1,20}$/.test(v.value)).map((v) => v.value);
        return {
          id: r.recordID,
          // Names only, for highlighting: the tagged people's IDs stay on the server.
          mentions: await Promise.all(tagged.map(labelFor)),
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

  // Allow-list: only the suggestion's ID, the text and the tagged members are saved.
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

    // Tags are for signed-in members; an anonymous comment never gets any.
    if (identity.kind === 'member') {
      for (const userId of await mentionIds(identity, body.mentions, parsed.text)) values.push({ name: 'mentions', value: userId });
    }

    const id = await createRecord(identity, COMMENTS_MODULE_ID, values);
    return NextResponse.json({ ok: true, id }, { headers });
  } catch (e) {
    if (e instanceof ReauthRequired) return fail(e.message, 401, { reauth: true });
    console.error('[api/comments] create failed:', e);
    return fail('Could not post your comment, please try again.', 502);
  }
}
