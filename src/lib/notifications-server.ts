import { findAllRecords, findRecords, countRecords, readFullRecord, readRecord, updateRecord, ReauthRequired, type FoundRecord, type WriteIdentity } from '@/lib/corteza-write';
import { COMMENTS_MODULE_ID, TARGETS } from '@/lib/comments-server';
import { memberLabel } from '@/lib/creator-label';
import { fetchOrgServer } from '@/lib/server-api';
import { SUGGESTION_MODULE_ID } from '@/lib/votes-server';
import type { NotificationsResponse } from '@/lib/types';

// A member's notifications. Server-only, and always with the member's own token.
//
// Every search and change is limited to records whose recipient is the signed-in member, on top
// of Corteza's own permissions: an admin's account can see everyone's notifications in Corteza.

const NOTIFICATIONS_MODULE_ID = '526722755035398145';
const SHOWN = 10;
const PREVIEW = 200;

export type Member = WriteIdentity & { kind: 'member'; userId: string };

const mine = (member: Member) => `recipient='${member.userId}'`;
const unread = (member: Member) => `${mine(member)} AND read_at IS NULL`;

/** The newest notifications and how many are unread in total. */
export async function loadNotifications(member: Member): Promise<NotificationsResponse> {
  const [records, unreadCount] = await Promise.all([
    findRecords(member, NOTIFICATIONS_MODULE_ID, mine(member), { limit: SHOWN, sort: 'createdAt DESC' }),
    countRecords(member, NOTIFICATIONS_MODULE_ID, unread(member)),
  ]);
  const texts = await commentTexts(member, records.map((r) => r.values.related_comment).filter(isId));
  const notifications = await Promise.all(
    records.map(async (r) => ({
      id: r.recordID,
      message: r.values.message ?? 'You have a new notification',
      comment: texts.get(r.values.related_comment) ?? null,
      // The public handle only, never a real name.
      actor: /^[1-9]\d{0,19}$/.test(r.values.actor ?? '') ? await memberLabel(member, r.values.actor) : null,
      createdAt: r.createdAt,
      unread: !r.values.read_at,
    })),
  );
  return { notifications, unread: unreadCount };
}

/** The start of each linked comment, found with one search however many there are. A deleted
 *  comment is left out, and if the search fails the list still loads without the text. */
async function commentTexts(member: Member, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  try {
    const found = await findRecords(member, COMMENTS_MODULE_ID, [...new Set(ids)].map((id) => `ID=${id}`).join(' OR '), { limit: SHOWN });
    return new Map(
      found.map((c) => {
        const text = (c.values.Comment ?? '').trim();
        return [c.recordID, text.length > PREVIEW ? `${text.slice(0, PREVIEW).trimEnd()}…` : text];
      }),
    );
  } catch (e) {
    if (e instanceof ReauthRequired) throw e;
    console.error('[notifications] could not load the comment text:', e);
    return new Map();
  }
}

/** Sets read_at, the only field a member may change. Every other value, and the owner (the
 *  workflow that created it), is sent back as it was. */
async function setRead(member: Member, record: FoundRecord, when: string): Promise<void> {
  const values = [...record.allValues.filter((v) => v.name !== 'read_at' && !!v.value), { name: 'read_at', value: when }];
  await updateRecord(member, NOTIFICATIONS_MODULE_ID, record.recordID, values, record.ownedBy);
}

/** Marks one of the member's notifications read and says where it leads. Null if it isn't theirs. */
export async function openNotification(member: Member, id: string): Promise<{ href: string | null } | null> {
  const record = await readFullRecord(member, NOTIFICATIONS_MODULE_ID, id);
  if (!record || record.values.recipient !== member.userId) return null;
  if (!record.values.read_at) await setRead(member, record, new Date().toISOString());
  // It is marked read by now, so failing to work out the link must not look like a failed click.
  const href = await linkFor(member, record.values).catch((e) => {
    console.error('[notifications] could not work out the link:', e);
    return null;
  });
  return { href };
}

export async function markAllRead(member: Member): Promise<void> {
  const records = await findAllRecords(member, NOTIFICATIONS_MODULE_ID, unread(member));
  const when = new Date().toISOString();
  // A few at a time, to go easy on the Corteza server.
  for (let i = 0; i < records.length; i += 5) {
    await Promise.all(records.slice(i, i + 5).map((r) => setRead(member, r, when)));
  }
}

const isId = (v: string | undefined): v is string => !!v && /^[1-9]\d{0,19}$/.test(v);

/** The page in this app for what a notification is about, or null if there isn't one. */
async function linkFor(member: Member, values: Record<string, string>): Promise<string | null> {
  const commentId = isId(values.related_comment) ? values.related_comment : null;
  const comment = commentId ? await readRecord(member, COMMENTS_MODULE_ID, commentId) : null;
  const target = (field: string) => [values[field], comment?.[field]].find(isId);

  const suggestionId = target('related_suggestion');
  if (suggestionId) {
    const orgId = (await readRecord(member, SUGGESTION_MODULE_ID, suggestionId))?.Organization;
    if (!isId(orgId)) return null;
    // Only community-style organization pages have a Suggestions tab (see OrgPage.tsx).
    const type = (await fetchOrgServer(orgId))?.type;
    if (type !== 'Community Group' && type !== 'DD Government') return null;
    return `/org/${orgId}?tab=suggestions&suggestion=${suggestionId}${comment ? `&comment=${commentId}` : ''}`;
  }
  const itemId = target(TARGETS.item.field);
  if (itemId) return `/item/${itemId}${comment ? `?comment=${commentId}` : ''}`;
  const projectId = target(TARGETS.project.field);
  if (projectId) return `/project/${projectId}${comment ? `?comment=${commentId}` : ''}`;
  return null;
}
