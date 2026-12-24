// Shared types for the WikiGov org page + Sankey.

/** A node in the nested revenue/spending tree returned by the API. */
export interface RawNode {
  name: string;
  /** Budget Category record ID. Set by the /sankey workflow on category nodes (not on ledger entries). */
  categoryID?: string;
  amount?: number;
  children?: RawNode[];
  entries?: RawNode[];
  legalBasis?: string;
  hasChain?: boolean;
  ledgerID?: string;
  transactionID?: string;
  merchant?: string;
  description?: string;
  reference?: string;
  date?: string;
  side?: string;
  planned?: number;
}

/** Top-level Sankey payload. */
export interface SankeyData {
  org?: string;
  year?: number;
  revenue: number;
  spending: number;
  revenue_data: { name: string; children: RawNode[] };
  spending_data: { name: string; children: RawNode[] };
}

export type NodeType =
  | 'org'
  | 'credit-category'
  | 'credit-sub'
  | 'credit-leaf'
  | 'debit-category'
  | 'debit-sub'
  | 'debit-leaf';

/** A node before the d3-sankey layout runs. */
export interface GraphNode {
  id: string;
  label: string;
  type: NodeType;
  colour: string;
  planned: number;
  legalBasis: string;
  hasChain: boolean;
  dataNode: RawNode | null;
  index?: number;
  /** Index (into the nodes array) of this node's parent in the tree. Undefined for org-centre. */
  parent?: number;
}

export interface GraphLink {
  source: number;
  target: number;
  value: number;
  ledgerID?: string;
  txnID?: string;
  hasChain?: boolean;
  legalBasis?: string;
}

/** Org metadata returned by the /org gateway endpoint. */
export interface OrgData {
  name?: string;
  type?: string;
  subType?: string;
  status?: string;
  jurisdiction?: string;
  website?: string;
  description?: string;
  /** Corteza attachment ID of the org's image; served via /api/org-image/[id]. */
  coverPhoto?: string | null;
}

/** A frame in the drawer's drill-down back-stack. */
export interface DrawerCategoryFrame {
  kind: 'category';
  dataNode: RawNode;
  label: string;
  amount: number;
  side: 'credit' | 'debit';
  eyebrow: string;
}

export interface DrawerTraceFrame {
  kind: 'trace';
  entry: RawNode;
  label: string;
  side: 'credit' | 'debit';
  traceData: TraceData | null;
  traceError: string | null;
}

export type DrawerFrame = DrawerCategoryFrame | DrawerTraceFrame;

/** A single org as returned by the /orgs list endpoint. */
export interface OrgSummary {
  orgId?: string;
  id?: string;
  name?: string;
  type?: string;
  subType?: string;
  status?: string;
  description?: string;
  jurisdiction?: string;
  city?: string;
  province?: string;
  state?: string;
  country?: string;
  /** From /orgs: 'community' (native: Community Group, DD Government), else 'government' (observed). */
  category?: 'government' | 'community';
  /** Province / state / union territory, walked up from the org's Jurisdiction. */
  region?: string | null;
  /** The Country jurisdiction's Code (e.g. CA, IN); null until that Code is filled in. */
  countryCode?: string | null;
  /** Corteza File attachment id of the org's logo (served by /api/org-image/[id]). */
  coverPhoto?: string | null;
}

export interface OrgsResponse {
  orgs: OrgSummary[];
}

/** An item (agenda item / decision) from the /items endpoint. */
export interface Item {
  itemId?: string;
  itemNumber?: string;
  subject?: string;
  type?: string;
  date?: string;
  description?: string;
  /** Item.Status (IM-17). Missing until the /items gateway sends it. */
  status?: string | null;
}

export interface ItemsResponse {
  items: Item[];
}

/** A public task nested in a project (only To Do / In Progress rows). */
export interface ProjectTask {
  taskId?: string;
  title?: string | null;
  description?: string | null;
  domain?: string | null;
  status?: string | null;
  assigneeId?: string | null;
  reputationReward?: string | null;
  currency?: string | null;
  dueDate?: string | null;
  isRealCurrency?: boolean;
  claimed?: boolean;
}

/** counts covers EVERY job on the project (incl. Backlog/Done), so it can exceed tasks.length. */
export interface ProjectCounts {
  total: number;
  done: number;
  open: number;
  unclaimed: number;
}

/** A project from the /projects endpoint. */
export interface Project {
  projectId?: string;
  name?: string;
  status?: string;
  dueDate?: string;
  /** Date only, e.g. "2024-05-01". */
  startDate?: string | null;
  /** The number as Corteza stores it, so usually a string. */
  financialReward?: string | number | null;
  currency?: string | null;
  /** The Department record the project belongs to, and its name as stored. */
  departmentId?: string | null;
  departmentName?: string | null;
  description?: string | null;
  /** Project-level domain; used for filtering only when the project has no public tasks. */
  domain?: string | null;
  /** Authorizing Item (resolved server-side); all null when the project has no linked item. */
  itemId?: string | null;
  itemNumber?: string | null;
  itemSubject?: string | null;
  projectNumber?: string | null;
  createdAt?: string | null;
  /** Corteza user ID of whoever created the project ("" or "0" when none). */
  createdBy?: string | null;
  /** That person's label (handle or member_xxxx), added by our /api/projects route. */
  author?: string | null;
  tasks?: ProjectTask[];
  domains?: string[];
  counts?: ProjectCounts;
}

export interface ProjectsResponse {
  projects: Project[];
  total?: number;
  totalAvailable?: number | string;
  openTasks?: number;
  /** Keys are capitalized domain names plus "unspecified". */
  domainCounts?: Record<string, number>;
}

/** A suggestion from the /suggestions endpoint (org-page Suggestions tab). */
export interface Suggestion {
  suggestionId?: string;
  subject?: string;
  text?: string;
  category?: string;
  /** The Team (Department record name) this suggestion was routed to; null/absent when not yet tagged. */
  department?: string | null;
  status?: string;
  createdAt?: string;
  updatedAt?: string | null;
  /** Reference number like SUG-01; blank on older records. */
  ref?: string | null;
  /** The org this suggestion is about (Source Organization), when filed under a different one, e.g. a data request. */
  sourceOrgId?: string | null;
  /** True for anonymous submissions. The fingerprint itself is never sent. */
  anonymous?: boolean;
  /** Member handle, anon_xxxxxx, or member_xxxx. Null for records with no owner. */
  author?: string | null;
  /** Vote total: upvotes minus downvotes, kept up to date in Corteza by the Reaction workflow. */
  score?: number;
  /** This visitor's own live vote, if any. */
  myVote?: 'up' | 'down' | null;
  /** How many comments it has. Null if they couldn't be counted. */
  commentCount?: number | null;
}

/** A comment from our /api/comments route. */
export interface Comment {
  id: string;
  text: string;
  /** Member handle, member_xxxx, or "Anonymous". */
  author: string;
  anonymous: boolean;
  /** Written by the person looking. */
  mine: boolean;
  canEdit: boolean;
  canDelete: boolean;
  createdAt: string | null;
  edited: boolean;
  /** For replies, which aren't built yet. */
  parentId: string | null;
  /** Names of the members tagged in it, to highlight their @Name. */
  mentions: string[];
}

/** The signed-in member's newest notifications, from /api/notifications. */
export interface NotificationsResponse {
  notifications: {
    id: string;
    message: string;
    /** The start of the comment it's about, or null. */
    comment: string | null;
    /** Public handle of who caused it, or null. */
    actor: string | null;
    createdAt: string | null;
    unread: boolean;
  }[];
  /** All unread ones, which can be more than are listed. */
  unread: number;
}

/** A member who can be @tagged: Corteza sign-in user ID and public handle. */
export interface MentionMember {
  id: string;
  name: string;
}

export interface CommentsResponse {
  comments: Comment[];
  /** Who a new comment would be posted as; name is null for a signed-out visitor. */
  viewer: { name: string | null };
}

export interface SuggestionsResponse {
  suggestions: Suggestion[];
}

/** A single item record from the /item gateway endpoint (API_Item Record workflow). */
export interface ItemRecordProject {
  projectId?: string;
  name?: string;
  phase?: string;
  endDate?: string;
  budget?: string | number | null;
}

export interface ItemRecordMeeting {
  meetingId?: string;
  committee?: string;
  date?: string;
  meetingNumber?: string;
}

/** The Suggestion that led to this Item, if any — Traces From. Only the first
 *  linked Suggestion is resolved; `count` carries the true total so the UI can
 *  show "+N more" and point to the full list in Corteza. */
export interface ItemRecordSuggestion {
  suggestionId?: string;
  subject?: string;
  count?: number;
}

/** The Voting Result that decided this Item, if any — Traces From. */
export interface ItemRecordVote {
  outcome?: string;
  yes?: number;
  no?: number;
}

/** The Constitution/Legal Basis record this Item authorized, if any — Leads To. */
export interface ItemRecordConstitution {
  id?: string;
  name?: string;
}

/** A Transaction/Ledger entry authorized by this Item — Leads To. */
export interface ItemRecordTransaction {
  transactionId?: string;
  description?: string;
  amount?: number | string | null;
  date?: string;
}

export interface ItemRecordData {
  itemId?: string;
  subject?: string;
  itemNumber?: string;
  /** Item.Status. Gateway workflows before V3.1 sent the Type here by mistake. */
  status?: string;
  /** Item.Type (gateway V3.1+). */
  type?: string;
  /** The org this item belongs to (gateway V3.1+), for the back link. */
  organizationId?: string;
  /** Corteza user ID of whoever created the item ("" or "0" when none). */
  createdBy?: string;
  /** That person's label (handle or member_xxxx), added by /api/item-panel. */
  author?: string | null;
  /** Every linked Suggestion (ItemSuggestionRelation, up to 20; gateway V3.1+). */
  suggestionIds?: string[];
  date?: string;
  plainSummary?: string;
  /** Item.Attachments IDs in upload order (gateway /item, added Dec 2026). Shown via /api/item-image/<itemId>/<n>. */
  attachments?: string[];
  link?: string;
  suggestion?: ItemRecordSuggestion | null;
  vote?: ItemRecordVote | null;
  authorizedConstitution?: ItemRecordConstitution | null;
  projects?: ItemRecordProject[];
  transactions?: ItemRecordTransaction[];
  meetingDiscussedIn?: ItemRecordMeeting[];
  error?: string;
}

/** A single project record from the /project gateway endpoint (API_Project Record workflow). */
export interface ProjectLedgerEntry {
  ledgerId?: string;
  amount?: number | null;
  description?: string;
  date?: string;
}

export interface ProjectRecordData {
  projectId?: string;
  name?: string;
  status?: string;
  priority?: string;
  dueDate?: string;
  description?: string;
  reputationReward?: number | null;
  authorizingItem?: {
    itemId?: string;
    subject?: string;
    itemNumber?: string;
    date?: string;
  } | null;
  ledgerEntries?: ProjectLedgerEntry[];
  totalSpent?: number | null;
  error?: string;
}

/** An Item authorized by this Constitution via a Passed Amendment. */
export interface ConstitutionAuthorizedItem {
  itemId?: string;
  subject?: string;
  itemNumber?: string;
  date?: string;
  status?: string;
}

/** A single constitution/legal-basis record from the /constitution gateway endpoint (API_Constitution Record workflow). */
export interface ConstitutionRecordData {
  id?: string;
  name?: string;
  subTitle?: string;
  type?: string;
  number?: string;
  status?: string;
  enacted?: string;
  category?: string;
  description?: string;
  link?: string;
  authorizedItems?: ConstitutionAuthorizedItem[];
  error?: string;
}

/** People tab — /people gateway endpoint (API_People Endpoint v1). */
export type OfficialStatus = 'recorded' | 'role_not_recorded' | 'holder_not_recorded';

export interface Official {
  name: string | null;
  position: string | null;
  positionId: string | null;
  personId: string | null;
  startDate: string | null;
  endDate: string | null;
  status: OfficialStatus;
}

export interface OrgMember {
  name: string | null;
  userId: string | null;
  role: string | null;
  startDate: string | null;
}

export interface PeopleCounts {
  officials: number;
  recorded: number;
  gaps: number;
  members: number;
}

/** An active Department (gov orgs) or Team (POD groups) of the org, from /people (API_People Endpoint v2).
 *  Already ordered; the page shows the top-level ones (no parent) as circles. */
export interface Department {
  id: string;
  name: string | null;
  number: string | null;
  type: string | null;
  parentId: string | null;
}

/** What a comment can be about. */
export type CommentTarget = 'suggestion' | 'item' | 'project';

export interface PeopleResponse {
  orgId?: string;
  /** Absent until /people is switched to v2. */
  departments?: Department[];
  officials: Official[];
  members: OrgMember[];
  counts: PeopleCounts;
  nextCursor: string | null;
}

/** A single ledger entry record from the /ledger gateway endpoint (API_Ledger Record v1 workflow). */
export interface TreasuryAccountSummary {
  accountNumber?: string | null;
  nickname?: string | null;
}

export interface BudgetCategorySummary {
  name?: string | null;
  number?: string | null;
}

export interface LedgerTransactionSummary {
  transactionNumber?: string | null;
  from?: TreasuryAccountSummary | null;
  to?: TreasuryAccountSummary | null;
}

export interface LedgerDetailData {
  ledgerId?: string;
  amount?: number | string | null;
  date?: string | null;
  type?: string | null;
  merchant?: string | null;
  description?: string | null;
  referenceNumber?: string | null;
  currency?: string | null;
  budgetCategory?: BudgetCategorySummary | null;
  transaction?: LedgerTransactionSummary | null;
  /** Whether Item/Legal_Basis/Project are set DIRECTLY on this Ledger record,
   *  as opposed to resolved indirectly by /trace (e.g. Legal Basis -> Amendment -> Item). */
  hasDirectItem?: boolean;
  hasDirectLegalBasis?: boolean;
  hasDirectProject?: boolean;
  error?: string;
}

/** Loosely-typed trace/chain payload from the /trace gateway endpoint. */
export interface TraceData {
  hasChain?: boolean;
  legalBasis?: string;
  transactionId?: string;
  chain?: {
    item?: { id?: string; number?: string; subject?: string };
    suggestion?: { count?: number; previewSubject?: string };
    vote?: { outcome?: string };
    project?: { id?: string; name?: string; status?: string };
    legalBasis?: { id?: string; name?: string; type?: string; number?: string; status?: string; link?: string };
  };
}
