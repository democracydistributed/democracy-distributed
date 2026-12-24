import { findAllRecords, getAnonymousToken, type FoundRecord, type WriteIdentity } from './corteza-write';
import { DEPARTMENT_MODULE_ID } from './suggestion-departments';
import type { Project, ProjectsResponse, ProjectTask } from './types';

// Server-only. An org's projects for the Projects tab and the sitemap, read straight from
// Corteza's REST API as the anonymous service account.
//
// This replaces the gateway's /projects workflow (API_Org_Project List). The database part
// of that workflow took about 1.7 s for City of Toronto's 821 projects, but the workflow as a
// whole took 10 to 16 s: it turned every record into text, unpacked it again in its
// JavaScript step, and saved each run (about 1 MB) to automation_sessions. Here the same
// reads are reshaped in Node, which takes milliseconds, and nothing is saved.
//
// The response keeps the shape the workflow returned, plus each project's department and start
// date. Only the fields listed below go out, whatever else the records hold.

export const PROJECT_MODULE_ID = '400783829086568449';
export const JOB_MODULE_ID = '394663301000200193';
export const ITEM_MODULE_ID = '404424858832076801';

const ID = /^\d{1,20}$/;

/** Records per request while paging. Corteza follows a cursor, so nothing is ever cut off. */
const PAGE_SIZE = 1000;

/** Item IDs per lookup, so the query string stays a sensible length. */
const ITEM_IDS_PER_QUERY = 100;

const PUBLIC_TASK = new Set(['To Do', 'In Progress', 'Ongoing']);
const CLOSED_TASK = new Set(['Done', 'Cancelled']);
const REAL_CURRENCY = new Set(['CAD', 'USD', 'INR']);

/** First value of a field, or null when it is missing or empty (the workflow's rule). */
function field(r: FoundRecord, name: string): string | null {
  const v = r.allValues.find((x) => x.name === name)?.value;
  return v ? v : null;
}

const normStatus = (s: string | null) => (s === 'Ongoing' ? 'In Progress' : s);

/** Just the org's project IDs, for the sitemap: one paged read, no Jobs or Items. */
export async function loadOrgProjectIds(orgId: string): Promise<string[]> {
  if (!ID.test(orgId)) throw new Error('Unknown organization');
  const who: WriteIdentity = { kind: 'anonymous', token: await getAnonymousToken() };
  const records = await findAllRecords(who, PROJECT_MODULE_ID, `Organization = '${orgId}'`, undefined, PAGE_SIZE);
  return records.map((r) => r.recordID);
}

export async function loadOrgProjects(orgId: string, identity?: WriteIdentity): Promise<ProjectsResponse> {
  if (!ID.test(orgId)) throw new Error('Unknown organization');
  const who: WriteIdentity = identity ?? { kind: 'anonymous', token: await getAnonymousToken() };
  const byOrg = `Organization = '${orgId}'`;

  // Projects, Jobs and Departments don't depend on each other, so they are read at the same time.
  // Departments: every one the org has, inactive ones too, since older projects can point to them.
  const [projectRecords, jobRecords, departmentRecords] = await Promise.all([
    findAllRecords(who, PROJECT_MODULE_ID, byOrg, undefined, PAGE_SIZE),
    findAllRecords(who, JOB_MODULE_ID, byOrg, undefined, PAGE_SIZE),
    findAllRecords(who, DEPARTMENT_MODULE_ID, byOrg, undefined, PAGE_SIZE),
  ]);
  const departmentNames = new Map(departmentRecords.map((d) => [d.recordID, field(d, 'Department_Name')]));

  // The Items the projects point to, for the item number and subject on each card.
  const itemIds = [...new Set(projectRecords.map((p) => field(p, 'Item')).filter((id): id is string => !!id && ID.test(id)))];
  const itemChunks: string[][] = [];
  for (let i = 0; i < itemIds.length; i += ITEM_IDS_PER_QUERY) itemChunks.push(itemIds.slice(i, i + ITEM_IDS_PER_QUERY));
  const itemSets = await Promise.all(
    itemChunks.map((ids) => findAllRecords(who, ITEM_MODULE_ID, ids.map((id) => `recordID = '${id}'`).join(' OR '), undefined, PAGE_SIZE)),
  );
  const itemById = new Map<string, { number: string | null; subject: string | null }>();
  for (const it of itemSets.flat()) {
    const subject = field(it, 'Subject');
    itemById.set(it.recordID, { number: field(it, 'Item_Number'), subject: subject ? subject.substring(0, 200) : null });
  }

  type RawTask = ProjectTask & { rawStatus: string | null };
  const tasksByProject = new Map<string, RawTask[]>();
  for (const j of jobRecords) {
    const pid = field(j, 'Project');
    if (!pid) continue;
    const list = tasksByProject.get(pid) ?? [];
    list.push({
      taskId: j.recordID,
      title: field(j, 'Job_Name'),
      description: field(j, 'Description'),
      domain: field(j, 'Domain'),
      status: normStatus(field(j, 'Status')),
      rawStatus: field(j, 'Status'),
      assigneeId: field(j, 'Owner'),
      reputationReward: field(j, 'Reputation_Reward'),
      currency: field(j, 'Currency'),
      dueDate: field(j, 'Due_Date'),
    } as RawTask);
    tasksByProject.set(pid, list);
  }

  const domainCounts: Record<string, number> = {};
  let openTasks = 0;

  const projects: Project[] = projectRecords.map((p) => {
    const all = tasksByProject.get(p.recordID) ?? [];
    let done = 0;
    let open = 0;
    let unclaimed = 0;
    const domains: string[] = [];
    const tasks: ProjectTask[] = all.map(({ rawStatus, ...task }) => {
      if (rawStatus === 'Done') done++;
      if (!rawStatus || !CLOSED_TASK.has(rawStatus)) {
        open++;
        if (!task.assigneeId) unclaimed++;
      }
      const key = task.domain ? task.domain : 'unspecified';
      if (!domains.includes(key)) domains.push(key);
      if (rawStatus && PUBLIC_TASK.has(rawStatus)) {
        openTasks++;
        domainCounts[key] = (domainCounts[key] || 0) + 1;
      }
      return { ...task, isRealCurrency: REAL_CURRENCY.has(task.currency ?? ''), claimed: !!task.assigneeId };
    });

    const currency = field(p, 'Currency');
    const itemRef = field(p, 'Item');
    const item = itemRef ? itemById.get(itemRef) : undefined;
    const departmentId = field(p, 'Department');
    return {
      projectId: p.recordID,
      name: field(p, 'Project_Name'),
      description: field(p, 'Description'),
      domain: field(p, 'Domain'),
      departmentId,
      departmentName: departmentId ? (departmentNames.get(departmentId) ?? null) : null,
      status: normStatus(field(p, 'Status')),
      startDate: field(p, 'Start_Date'),
      dueDate: field(p, 'Due_Date'),
      priority: field(p, 'Priority'),
      financialReward: field(p, 'Financial_Reward'),
      currency,
      itemId: itemRef,
      itemNumber: item ? item.number : null,
      itemSubject: item ? item.subject : null,
      projectNumber: field(p, 'Project_Number'),
      createdAt: p.createdAt,
      createdBy: p.createdBy && String(p.createdBy) !== '0' ? String(p.createdBy) : '',
      isRealCurrency: REAL_CURRENCY.has(currency ?? ''),
      tasks,
      domains,
      counts: { total: all.length, done, open, unclaimed },
    } as Project;
  });

  return { projects, total: projects.length, totalAvailable: projects.length, openTasks, domainCounts };
}
