import { createHash } from 'crypto';
import { getAnonymousToken, lookupUserHandle, type WriteIdentity } from '@/lib/corteza-write';

// Server-only. Turns a Corteza user ID into the name a page shows for that person: their
// handle, or a member_xxxx label when they have none (or it looks like an email). The same
// rule as suggestion and reaction authors, so one person reads the same everywhere.

const USER_ID = /^\d{1,20}$/;

/** A member's public label. Never an email, even if a handle was set to one. */
export async function memberLabel(identity: WriteIdentity, userId: string): Promise<string> {
  const handle = await lookupUserHandle(identity, userId);
  if (handle && !handle.includes('@')) return handle;
  return `member_${createHash('sha256').update(`dd_member_label:${userId}`).digest('hex').slice(0, 4)}`;
}

/** Labels for the creators of public records (proposals, projects), read as the anonymous
 *  service account because these panels look the same for every visitor. Empty, "0" or
 *  malformed IDs mean "no person" and are left out. One lookup per distinct person. If the
 *  lookup can't run at all, the map comes back empty and the panels show no person. */
export async function creatorLabels(userIds: Array<string | null | undefined>): Promise<Map<string, string>> {
  const ids = [...new Set(userIds.filter((id): id is string => !!id && id !== '0' && USER_ID.test(id)))];
  const labels = new Map<string, string>();
  if (!ids.length) return labels;
  let identity: WriteIdentity;
  try {
    identity = { kind: 'anonymous', token: await getAnonymousToken() };
  } catch (e) {
    console.error('[creator-label] no service token, showing records without a person:', e);
    return labels;
  }
  await Promise.all(ids.map(async (id) => labels.set(id, await memberLabel(identity, id))));
  return labels;
}
