import { findRecords, getWriteIdentity, ReauthRequired } from '@/lib/corteza-write';

export const DEPARTMENT_MODULE_ID = '406759284152467457';

export type Dept = { id: string; name: string; parentId: string | null };

/** The org's own active Departments/Teams (one query). Used to turn a guessed team name into
 *  a record ID on create, record IDs back into names on read, and to offer the "+ Add team"
 *  picker. Never throws (except a lapsed member login): the team is a nicety, so a failed
 *  lookup just means no team shows or gets set. */
export async function loadDepartments(identity: Awaited<ReturnType<typeof getWriteIdentity>>, orgId: string): Promise<Dept[]> {
  try {
    const recs = await findRecords(identity, DEPARTMENT_MODULE_ID, `Organization='${orgId}'`, { limit: 200 });
    return recs
      .filter((r) => r.values.Department_Name && (!r.values.Status || r.values.Status === 'Active'))
      .map((r) => ({ id: r.recordID, name: r.values.Department_Name, parentId: r.values.Parent_Department || null }));
  } catch (e) {
    if (e instanceof ReauthRequired) throw e;
    console.error('[api/suggestions] could not load departments (continuing without teams):', e);
    return [];
  }
}
