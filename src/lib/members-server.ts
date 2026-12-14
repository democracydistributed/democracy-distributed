import { lookupUserHandle, findAllRecords, type WriteIdentity } from '@/lib/corteza-write';
import { isPublicHandle } from '@/lib/member-activity';

// The members who can be @tagged. Server-only. Each member has a User_c record whose user_id
// field is their Corteza sign-in user ID. Those records also hold a real name and an email
// address; neither is read out of here. The name shown is the public handle.

const USER_C_MODULE_ID = '394593646591541249';
// Has a User_c record but is Corteza's own workflow account, not a person.
const WORKFLOW_USER_ID = '407468505407946753';

export interface Member {
  id: string;
  name: string;
}

const TTL_MS = 5 * 60_000;
let cached: { members: Member[]; expiresAt: number } | null = null;

/** Every taggable member, sorted by name. Cached per server instance for 5 minutes; only
 *  public data (ID and handle) is kept. Call it for signed-in members only. */
export async function listMembers(identity: WriteIdentity): Promise<Member[]> {
  if (cached && cached.expiresAt > Date.now()) return cached.members;
  const records = await findAllRecords(identity, USER_C_MODULE_ID, '');
  const ids = [...new Set(records.map((r) => r.values.user_id ?? '').filter((id) => /^\d{1,20}$/.test(id) && id !== WORKFLOW_USER_ID))];
  const found = await Promise.all(ids.map(async (id) => ({ id, name: await lookupUserHandle(identity, id) })));
  const members = found
    .filter((m): m is Member => isPublicHandle(m.name))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (members.length) cached = { members, expiresAt: Date.now() + TTL_MS };
  return members;
}
