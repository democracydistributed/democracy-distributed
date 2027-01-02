import { countRecords, findAllRecords, getAnonymousToken, type FoundRecord, type WriteIdentity } from './corteza-write';
import { BUDGET_CATEGORY_MODULE_ID } from './reactions-server';
import type { RawNode, SankeyData } from './types';

// Server-only. An org's money-flow chart data, read straight from Corteza's REST API as the
// anonymous service account.
//
// This replaces the gateway's /sankey workflow and follows its rules:
// - Categories are the org's own Budget Categories. A category's Type decides the side:
//   Credit is revenue, anything else is spending. The Ledger row's own Type is not used.
// - If the org owns treasury accounts, only Ledger rows in those accounts count.
// - A category with sub-categories shows only its sub-categories; one with none shows its
//   Ledger rows. Empty branches are left out.
// - The totals include every matching row, whether or not its category ends up in the tree.
// The workflow stopped at 2,000 Ledger rows without saying so; this reads them all.

const TREASURY_ACCOUNT_MODULE_ID = '395663570093735937';
const LEDGER_MODULE_ID = '395676776111538177';

const ID = /^\d{1,20}$/;
const PAGE_SIZE = 500;
/** IDs per "A OR B OR …" query, to keep request addresses short. */
const IDS_PER_QUERY = 50;
/** Far above any real org today. A chart bigger than this errors instead of loading forever. */
const MAX_LEDGER_ROWS = 20000;
/** Accounts holding more rows than this are searched by category instead, so rows with no
 *  category don't slow the chart down or count towards the limit above. */
const ACCOUNT_SEARCH_MAX_ROWS = 5000;

const byRecordId = (a: FoundRecord, b: FoundRecord) =>
  a.recordID.length - b.recordID.length || (a.recordID < b.recordID ? -1 : a.recordID > b.recordID ? 1 : 0);

function idQueries(field: string, ids: string[]): string[] {
  const queries: string[] = [];
  for (let i = 0; i < ids.length; i += IDS_PER_QUERY) {
    queries.push(ids.slice(i, i + IDS_PER_QUERY).map((id) => `${field} = '${id}'`).join(' OR '));
  }
  return queries;
}

async function findLedgerRows(
  who: WriteIdentity,
  field: string,
  ids: string[],
  keep: (r: FoundRecord) => boolean = () => true,
): Promise<FoundRecord[]> {
  const rows: FoundRecord[] = [];
  for (const query of idQueries(field, ids)) {
    const found = await findAllRecords(who, LEDGER_MODULE_ID, query, undefined, PAGE_SIZE, MAX_LEDGER_ROWS - rows.length);
    rows.push(...found.filter(keep));
  }
  return rows.sort(byRecordId);
}

/** The Ledger rows the chart is built from. Either search gives the same chart as the
 *  workflow's "(any category) AND (any account)" search, without the very long query. */
async function loadLedger(who: WriteIdentity, categoryIds: string[], accountIds: string[]): Promise<FoundRecord[]> {
  if (!accountIds.length) return findLedgerRows(who, 'Budget_Category', categoryIds);

  let inAccounts = 0;
  for (const query of idQueries('Treasury_Account', accountIds)) {
    inAccounts += await countRecords(who, LEDGER_MODULE_ID, query);
  }
  if (inAccounts <= ACCOUNT_SEARCH_MAX_ROWS) return findLedgerRows(who, 'Treasury_Account', accountIds);

  const accounts = new Set(accountIds);
  return findLedgerRows(who, 'Budget_Category', categoryIds, (r) => accounts.has(r.values.Treasury_Account));
}

/** The chart tree from an org's category and Ledger records. */
export function buildSankey(orgId: string, categories: FoundRecord[], ledger: FoundRecord[]): SankeyData {
  const cats = new Map(
    categories.map((r) => [
      r.recordID,
      {
        name: r.values.Budget_Category_Name ?? '',
        type: r.values.Type || 'Debit',
        parent: r.values.Parent_Budget_Category || '',
      },
    ]),
  );
  const childIds = new Map<string, string[]>();
  for (const [id, cat] of Array.from(cats)) {
    if (cat.parent) childIds.set(cat.parent, [...(childIds.get(cat.parent) ?? []), id]);
  }

  const rows = new Map<string, FoundRecord[]>();
  let revenue = 0;
  let spending = 0;
  const amountOf = (r: FoundRecord) => parseFloat(r.values.Amount) || 0;
  for (const r of ledger) {
    const catId = r.values.Budget_Category;
    const cat = cats.get(catId);
    if (!cat) continue;
    if (cat.type === 'Credit') revenue += amountOf(r);
    else spending += amountOf(r);
    const list = rows.get(catId);
    if (list) list.push(r);
    else rows.set(catId, [r]);
  }

  // The chart and its panels expect the org ID as the root label, as the workflow sent it.
  function node(catId: string, path: string): RawNode | null {
    const cat = cats.get(catId)!;
    const name = `${path} → ${cat.name}`;
    const subIds = childIds.get(catId);
    if (subIds) {
      const children = subIds.map((id) => node(id, name)).filter((n): n is RawNode => n !== null);
      return children.length ? { name, categoryID: catId, children } : null;
    }
    const own = rows.get(catId);
    if (!own) return null;
    const entries = own.map((r) => {
      const v = r.values;
      const description = v.Description || v.Merchant || v.Reference_Number || r.recordID;
      return {
        name: `${name} → ${description}`,
        amount: amountOf(r),
        ledgerID: r.recordID,
        transactionID: v.Transaction ?? '',
        hasChain: !!v.Transaction,
        legalBasis: v.Legal_Basis ?? '',
        description,
        merchant: v.Merchant || '',
        date: v.Date || '',
        reference: v.Reference_Number || '',
        side: cat.type.toLowerCase(),
      };
    });
    return { name, categoryID: catId, amount: entries.reduce((s, e) => s + e.amount, 0), entries } as RawNode;
  }

  const debit: RawNode[] = [];
  const credit: RawNode[] = [];
  for (const [id, cat] of Array.from(cats)) {
    if (cat.parent) continue;
    const root = node(id, orgId);
    if (root) (cat.type === 'Credit' ? credit : debit).push(root);
  }

  return {
    org: orgId,
    revenue,
    spending,
    spending_data: { name: 'Spending', children: [{ name: orgId, children: debit }] },
    revenue_data: { name: 'Revenue', children: [{ name: orgId, children: credit }] },
  } as SankeyData;
}

export async function loadSankey(orgId: string): Promise<SankeyData> {
  if (!ID.test(orgId)) throw new Error('Unknown organization');
  const who: WriteIdentity = { kind: 'anonymous', token: await getAnonymousToken() };
  const [categories, accounts] = await Promise.all([
    findAllRecords(who, BUDGET_CATEGORY_MODULE_ID, `Organization = '${orgId}'`, undefined, PAGE_SIZE),
    findAllRecords(who, TREASURY_ACCOUNT_MODULE_ID, `Organization_Owner = '${orgId}'`, undefined, PAGE_SIZE),
  ]);
  if (!categories.length) return buildSankey(orgId, [], []);

  const ledger = await loadLedger(who, categories.map((c) => c.recordID), accounts.map((a) => a.recordID));
  return buildSankey(orgId, categories, ledger);
}
