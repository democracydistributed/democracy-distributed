import { memberHeaders, noteAuthStatus } from './viewer';
// Gateway endpoints + typed fetch helpers.
//
// These are RELATIVE paths that hit our own origin and are proxied to the live
// gateway by a Next.js rewrite (see next.config.mjs). This sidesteps the gateway's
// broken CORS headers, which block direct browser fetches.
import type { ActivityData } from './activity';
import { parseSankeyResponse } from './sankey';
import type { CommentTarget, CommentsResponse, ItemRecordData, ItemsResponse, MentionMember, NotificationsResponse, OrgsResponse, PeopleResponse, ProjectRecordData, ProjectsResponse, SankeyData, SuggestionsResponse, TraceData } from './types';

const BASE = '/api/gateway';

export const TRACE_ENDPOINT = `${BASE}/trace`;
export const ORGS_ENDPOINT = `${BASE}/orgs`;
export const ITEMS_ENDPOINT = `${BASE}/items`;
export const ITEM_ENDPOINT = `${BASE}/item`;
export const PROJECTS_ENDPOINT = `${BASE}/projects`;
export const PROJECT_ENDPOINT = `${BASE}/project`;
export const PEOPLE_ENDPOINT = `${BASE}/people`;
export const SANKEY_ENDPOINT = `${BASE}/sankey`;
export const PILOT_COUNTS_ENDPOINT = `${BASE}/pilot/counts`;
export const PILOT_SIGNUP_ENDPOINT = `${BASE}/pilot/signup`;

/** Org-page preview cap on the officials list. The endpoint's counts.officials
 *  stays the true (pre-cap) total, so we can show "View all N" when it's bigger. */
export const PEOPLE_PREVIEW_LIMIT = 12;

/** Toronto is the only org with live data today — used as the demo/default org link. */
export const TORONTO_ORG_ID = '406019364987666433';

/** Every client-side call to our gateway proxy goes through this. `cache: 'no-store'` is
 *  non-negotiable here: whether a response is cacheable is entirely the proxy's decision
 *  (see GATEWAY_CACHE_ENABLED in the docs repo's build/caching.md) — the browser must never independently cache
 *  a gateway response on top of that, or it can end up replaying a response from long
 *  before the proxy's own cache (if any) would have expired. This bit us once already
 *  (see git history on fetchSuggestions) when only one endpoint had this set explicitly. */
async function gatewayFetch(url: string, init?: RequestInit): Promise<Response> {
  const write = !!init?.method && init.method !== 'GET';
  const res = await fetch(url, { ...init, headers: write ? { ...init.headers, ...memberHeaders() } : init?.headers, cache: 'no-store' });
  // A 401 from any of our routes (the notification bell's check included) may mean the login ended.
  noteAuthStatus(res);
  return res;
}

export async function fetchTrace(ledgerId: string): Promise<TraceData> {
  const res = await gatewayFetch(`${TRACE_ENDPOINT}?ledgerId=${encodeURIComponent(ledgerId)}`);
  if (!res.ok) throw new Error('HTTP ' + res.status + ' — ' + res.statusText);
  return res.json();
}

/** The org's money-flow chart data, fetched from the browser. Only used when the
 *  server didn't already send it: community orgs open on another tab, so their chart
 *  loads when someone opens Finances (see OrgPage). */
export async function fetchSankey(orgId: string): Promise<SankeyData> {
  const res = await gatewayFetch(`${SANKEY_ENDPOINT}?orgId=${encodeURIComponent(orgId)}`);
  if (!res.ok) throw new Error(`HTTP ${res.status} — ${res.statusText}`);
  return parseSankeyResponse(await res.json());
}

export async function fetchOrgs(): Promise<OrgsResponse> {
  const res = await gatewayFetch(ORGS_ENDPOINT);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const data = await res.json();
  return Array.isArray(data) ? { orgs: data } : data;
}

export async function fetchItems(orgId: string): Promise<ItemsResponse> {
  const res = await gatewayFetch(`${ITEMS_ENDPOINT}?orgId=${encodeURIComponent(orgId)}`);
  if (!res.ok) throw new Error(`HTTP ${res.status} — ${res.statusText}`);
  const data = await res.json();
  if (!data || !Array.isArray(data.items)) throw new Error('Unexpected response shape');
  return data;
}

export async function fetchItem(itemId: string): Promise<ItemRecordData> {
  const res = await gatewayFetch(`${ITEM_ENDPOINT}?itemId=${encodeURIComponent(itemId)}`);
  if (!res.ok) throw new Error(`HTTP ${res.status} — ${res.statusText}`);
  const raw = await res.json();
  // Gateway may return the assembled record as a JSON string.
  const data: ItemRecordData = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!data || data.error) throw new Error(data?.error || 'Item not found');
  return data;
}

/** An item record plus its description formatted as the proposal page shows it, for the proposal side panel. */
export async function fetchItemPanel(itemId: string): Promise<{ record: ItemRecordData; descriptionHtml: string }> {
  const res = await gatewayFetch(`/api/item-panel/${encodeURIComponent(itemId)}`);
  if (!res.ok) throw new Error(`HTTP ${res.status} — ${res.statusText}`);
  const data = await res.json();
  if (!data || !data.record) throw new Error(data?.error || 'Item not found');
  return { record: data.record, descriptionHtml: typeof data.descriptionHtml === 'string' ? data.descriptionHtml : '' };
}

export async function fetchProject(projectId: string): Promise<ProjectRecordData> {
  const res = await gatewayFetch(`${PROJECT_ENDPOINT}?projectId=${encodeURIComponent(projectId)}`);
  if (!res.ok) throw new Error(`HTTP ${res.status} — ${res.statusText}`);
  const raw = await res.json();
  const data: ProjectRecordData = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!data || data.error) throw new Error(data?.error || 'Project not found');
  return data;
}

export async function fetchPeople(orgId: string, limit: number = PEOPLE_PREVIEW_LIMIT): Promise<PeopleResponse> {
  const res = await gatewayFetch(`${PEOPLE_ENDPOINT}?orgId=${encodeURIComponent(orgId)}&limit=${limit}`);
  if (!res.ok) throw new Error(`HTTP ${res.status} — ${res.statusText}`);
  const raw = await res.json();
  // Gateway may hand back the assembled payload as a JSON string.
  const data: PeopleResponse = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!data || !Array.isArray(data.officials) || !Array.isArray(data.members)) {
    throw new Error('Unexpected response shape');
  }
  return data;
}

export interface PilotCounts {
  orgs: number;
  volunteers: number;
}

export async function fetchPilotCounts(): Promise<PilotCounts> {
  const res = await gatewayFetch(PILOT_COUNTS_ENDPOINT, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const raw = await res.json();
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const orgs = Number(data?.orgs ?? data?.organizations) || 0;
  const volunteers = Number(data?.volunteers ?? data?.vols) || 0;
  return { orgs: Math.max(0, Math.floor(orgs)), volunteers: Math.max(0, Math.floor(volunteers)) };
}

/** Reads projects through our own server route (src/app/api/projects), which adds each
 *  project's creator as a handle. The gateway only sends their user ID. */
export async function fetchProjects(orgId: string): Promise<ProjectsResponse> {
  const res = await gatewayFetch(`/api/projects?orgId=${encodeURIComponent(orgId)}`);
  if (!res.ok) throw new Error(`HTTP ${res.status} — ${res.statusText}`);
  const data = await res.json();
  if (!data || !Array.isArray(data.projects)) throw new Error('Unexpected response shape');
  return data;
}

/** Reads suggestions through our own server route (src/app/api/suggestions), the same way
 *  reactions work, not the gateway: the server adds the author's handle and keeps Email and
 *  the anonymous fingerprint out of the response. */
export async function fetchSuggestions(orgId: string): Promise<SuggestionsResponse> {
  let res = await gatewayFetch(`/api/suggestions?orgId=${encodeURIComponent(orgId)}`);
  // A temporary server hiccup (502/503/504) is retried once, quietly, before the user sees an error.
  if (res.status >= 502 && res.status <= 504) {
    await new Promise((r) => setTimeout(r, 600));
    res = await gatewayFetch(`/api/suggestions?orgId=${encodeURIComponent(orgId)}`);
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error || `The server didn't respond properly (HTTP ${res.status}). Please try again.`);
  }
  const data = await res.json();
  if (!data || !Array.isArray(data.suggestions)) throw new Error('Unexpected response shape');
  return data;
}

/** Meetings, agendas and decisions for the Activity tab (src/app/api/activity). */
export async function fetchActivity(orgId: string): Promise<ActivityData> {
  const res = await gatewayFetch(`/api/activity?orgId=${encodeURIComponent(orgId)}`);
  if (!res.ok) throw new Error(`HTTP ${res.status} — ${res.statusText}`);
  const data = await res.json();
  if (!data || !Array.isArray(data.meetings) || !Array.isArray(data.events)) throw new Error('Unexpected response shape');
  return data;
}

export interface NewMeeting {
  orgId: string;
  subject: string;
  /** ISO date-time. */
  start: string;
  /** ISO date-time, after start. */
  end?: string;
  location?: string;
}

export async function postMeeting(payload: NewMeeting): Promise<{ id: string }> {
  const res = await gatewayFetch('/api/meetings', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return { id: data.id };
}

export interface NewSuggestion {
  /** Omitted for site-wide (footer) feedback — the server files it under DD Central Government. */
  orgId?: string;
  /** The org the suggestion is about, when it is filed under a different one (e.g. DD Central). */
  sourceOrgId?: string;
  /** Org-page suggestions have a subject; footer feedback has a category instead. */
  subject?: string;
  text: string;
  category?: string;
  email?: string;
}

/** Posts a new suggestion through our own server route (src/app/api/suggestions),
 *  not the gateway — the server attaches the member's or the anonymous account's
 *  identity so the record has a real owner. */
export async function postSuggestion(payload: NewSuggestion): Promise<{ ok: boolean; id?: string; autoVoted?: boolean; department?: string | null; error?: string }> {
  const res = await gatewayFetch('/api/suggestions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

/** The org's top-level teams, for the "+ Add team" picker. */
export async function fetchTeams(orgId: string): Promise<{ id: string; name: string }[]> {
  const res = await gatewayFetch(`/api/suggestions/teams?orgId=${encodeURIComponent(orgId)}`);
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data.teams ?? [];
}

/** Fills in the team of a suggestion that has none. If someone else already set one, the server
 *  refuses (409) and says which, so the caller can just show that team. */
export async function setSuggestionTeam(suggestionId: string, teamId: string): Promise<{ department: string | null; alreadySet: boolean }> {
  const res = await gatewayFetch(`/api/suggestions/${encodeURIComponent(suggestionId)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ teamId }),
  });
  const data = await res.json().catch(() => null);
  if (res.status === 409 && data?.department) return { department: data.department, alreadySet: true };
  if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return { department: data.department ?? null, alreadySet: false };
}

/** Casts, switches or retracts (null) the visitor's vote on a suggestion. Resolves with the
 *  suggestion's new total, or null if the server couldn't read it back. */
export async function postVote(suggestionId: string, vote: 'up' | 'down' | null): Promise<number | null> {
  const res = await gatewayFetch('/api/suggestions/vote', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ suggestionId, vote }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return typeof data.score === 'number' ? data.score : null;
}

/** Comments on one suggestion, proposal or project, oldest first (src/app/api/comments). */
export async function fetchComments(target: CommentTarget, targetId: string): Promise<CommentsResponse> {
  const res = await gatewayFetch(`/api/comments?target=${target}&id=${encodeURIComponent(targetId)}`);
  const data = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(data?.comments)) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

/** The signed-in member's notifications (src/app/api/notifications). */
export async function fetchNotifications(): Promise<NotificationsResponse> {
  const res = await gatewayFetch('/api/notifications');
  const data = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(data?.notifications)) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

/** Marks one read and returns the page it leads to, or null if there isn't one. */
export async function openNotification(id: string): Promise<string | null> {
  const res = await gatewayFetch(`/api/notifications/${encodeURIComponent(id)}`, { method: 'POST' });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data.href ?? null;
}

export async function markAllNotificationsRead(): Promise<void> {
  const res = await gatewayFetch('/api/notifications/read-all', { method: 'POST' });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);
}

/** Members who can be @tagged. Signed-in members only. */
export async function fetchMembers(): Promise<MentionMember[]> {
  const res = await gatewayFetch('/api/comments/members');
  const data = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(data?.members)) throw new Error(data?.error || `HTTP ${res.status}`);
  return data.members;
}

async function sendComment(url: string, method: 'POST' | 'PATCH' | 'DELETE', body?: Record<string, unknown>): Promise<void> {
  const res = await gatewayFetch(url, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);
}

/** `asMember` says the page showed the visitor as signed in, so a lapsed login is reported
 *  instead of the comment quietly going up as Anonymous. */
export const postComment = (target: CommentTarget, targetId: string, text: string, asMember: boolean, mentions: string[]) =>
  sendComment('/api/comments', 'POST', { target, targetId, text, asMember, mentions });
export const editComment = (commentId: string, text: string) => sendComment(`/api/comments/${encodeURIComponent(commentId)}`, 'PATCH', { text });
export const deleteComment = (commentId: string) => sendComment(`/api/comments/${encodeURIComponent(commentId)}`, 'DELETE');

/** What a reaction is attached to. `relatedTo` is the category's full path (dataNode.name). */
export interface ReactionTarget {
  orgId: string;
  year: number | null;
  relatedTo: string;
  /** The amount shown in the drawer header when the visitor reacted. */
  amount?: number;
  /** The category's Budget Category record ID, when the data carries one. */
  categoryId?: string;
}

/** Saves a reaction. Reacting again to the same item changes the earlier one. */
export async function postReaction(t: ReactionTarget, reaction: string): Promise<void> {
  const res = await gatewayFetch('/api/reactions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ orgId: t.orgId, year: t.year, relatedTo: t.relatedTo, reaction, amountSeen: t.amount, categoryId: t.categoryId }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);
}

export interface ReactionSummary {
  total: number;
  /** Count per face, keyed by the face's name (Reasonable, Surprised, Confused, Concerned). */
  counts: Record<string, number>;
  /** Most recent first. `who` is a member's handle or an anonymous handle like anon_7f3a9c. */
  latest: { reaction: string; who: string; when: string | null }[];
  /** This visitor's own reaction to the item, or null. */
  mine: string | null;
}

/** Everything a drawer needs about reactions to one item, in one request: totals, recent
 *  responses, and this visitor's own reaction. Goes through our own server route. */
export async function fetchReactionSummary(t: ReactionTarget): Promise<ReactionSummary> {
  const qs = new URLSearchParams({ orgId: t.orgId, relatedTo: t.relatedTo });
  if (t.year !== null) qs.set('year', String(t.year));
  const res = await fetch(`/api/reactions/summary?${qs}`, { cache: 'no-store' });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return { total: data.total, counts: data.counts, latest: data.latest, mine: data.mine ?? null };
}
