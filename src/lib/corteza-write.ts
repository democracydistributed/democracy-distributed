import { cookies } from 'next/headers';
import { encode, getToken, type JWT } from 'next-auth/jwt';
import { NextResponse, type NextRequest } from 'next/server';

// Server-side write helpers for Corteza's compose REST API.
//
// Every write goes through ONE code path; the only thing that differs between a
// logged-in member and an anonymous visitor is which bearer token is attached
// (see Documentation/feedback-write-path-spec_v4.md §2). Kept generic — not
// Suggestion-specific — so /pilot/signup and future write routes reuse it.
//
// A write route needs `const identity = await getWriteIdentity(req)`, and `reauthResponse(e)`
// for a caught ReauthRequired. Only /api/viewer renews an expired token and saves the login
// cookie; every other route asks the browser to go through it first (RenewRequired).
//
// Only call this from a Route Handler or Server Action: renewal saves the login
// cookie via cookies().set(), which Next.js only allows there. It also reads the
// anonymous service account's client secret, so never import it client-side.
// (Those env vars have no NEXT_PUBLIC_ prefix, so Next.js won't ship their
// values to the browser even by mistake — they'd just be undefined.)

const CORTEZA = 'https://app.democracydistributed.com';
export const DD_NAMESPACE_ID = '375482071595876355';

/** `userId` is the member's Corteza user ID (the login's `sub`), used to find records they created. */
export type WriteIdentity = { kind: 'member'; token: string; userId?: string; expiresAt?: number } | { kind: 'anonymous'; token: string };

export class ReauthRequired extends Error {
  /** Why — for server logs only, never shown to the user. */
  reason: string;
  constructor(reason: string) {
    super('Your login has expired, please log in again.');
    this.reason = reason;
  }
}

/** The member's token is due for renewal, which this route doesn't do. Thrown before anything is
 *  read or written, so the browser can renew through /api/viewer and safely send the request again. */
export class RenewRequired extends ReauthRequired {
  constructor() {
    super('member token due for renewal');
    this.message = 'Please check you are still signed in, then try again.';
  }
}

/** The 401 for a ReauthRequired. Only RenewRequired carries the header the browser retries on
 *  (see RENEW_HEADER in lib/viewer.ts). */
export function reauthResponse(e: ReauthRequired) {
  const headers: Record<string, string> = { 'cache-control': 'no-store' };
  if (e instanceof RenewRequired) headers['x-dd-renew'] = '1';
  return NextResponse.json({ ok: false, error: e.message, reauth: true }, { status: 401, headers });
}

// ---- Anonymous service-account token (client_credentials) ----

let anonToken: { value: string; expiresAt: number } | null = null;

// Requests that arrive together (e.g. a drawer's several lookups) share one token
// request instead of each minting their own.
let anonTokenInFlight: Promise<string> | null = null;

export async function getAnonymousToken(): Promise<string> {
  // Reuse until a minute before expiry. Per-lambda-instance memory only; a cold
  // start just mints a fresh one, which is cheap.
  if (anonToken && Date.now() < anonToken.expiresAt - 60_000) return anonToken.value;
  if (!anonTokenInFlight) anonTokenInFlight = mintAnonymousToken().finally(() => { anonTokenInFlight = null; });
  return anonTokenInFlight;
}

async function mintAnonymousToken(): Promise<string> {
  const id = process.env.CORTEZA_ANON_CLIENT_ID;
  const secret = process.env.CORTEZA_ANON_CLIENT_SECRET;
  if (!id || !secret) throw new Error('Anonymous write client is not configured');

  const res = await fetch(`${CORTEZA}/auth/oauth2/token`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      authorization: 'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64'),
    },
    body: new URLSearchParams({ grant_type: 'client_credentials', scope: 'api' }),
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`Anonymous token request failed (HTTP ${res.status})`);
  const data = await res.json();
  if (!data?.access_token) throw new Error('Anonymous token response had no access_token');

  anonToken = { value: data.access_token, expiresAt: Date.now() + (Number(data.expires_in) || 300) * 1000 };
  return anonToken.value;
}

/** The Corteza user ID of the anonymous service account: who "created" every anonymous submission. */
export async function getAnonymousUserId(): Promise<string> {
  const token = await getAnonymousToken();
  const id = userIdFor(token);
  if (!id) throw new Error('Could not read the anonymous account’s user ID');
  return id;
}

// ---- Identity resolution ----

/** Returns the member's own Corteza token if they're logged in, otherwise the
 *  anonymous service account's. If the member's token is due for renewal this throws
 *  RenewRequired, unless `renew` is set (only /api/viewer sets it). Then it renews and
 *  saves the new token into the login cookie. If Corteza refuses, the login is ended: a
 *  GET carries on as a signed-out visitor, while a write throws ReauthRequired rather
 *  than quietly posting as anonymous under their nose.
 *
 *  Reads the token with getToken() rather than auth(): auth() only returns what
 *  the session callback returns, and putting the token there would also expose
 *  it to the browser at /api/auth/session (spec §5a). */
export async function getWriteIdentity(req: NextRequest, { renew = false } = {}): Promise<WriteIdentity> {
  const jwt = await getToken({
    req,
    secret: process.env.AUTH_SECRET,
    // Auth.js names the cookie `__Secure-...` on https; getToken defaults to the
    // non-secure name, so it has to be told which one to look for.
    secureCookie: isSecure(req),
  });

  // The page says it is showing a member (see MEMBER_HEADER in lib/viewer.ts). A read may already
  // have ended the login without the page knowing, so refuse the write rather than post it as anonymous.
  if (!jwt?.accessToken && req.method !== 'GET' && req.headers.get('x-dd-member')) {
    throw new ReauthRequired('page showed a member, but there is no login');
  }

  if (jwt?.accessToken) {
    // Corteza access tokens last 2h while the website login lasts 30 days, so an
    // expired token is normal for a returning member.
    if (jwt.expiresAt && Date.now() / 1000 >= jwt.expiresAt - 30) {
      if (!renew) throw new RenewRequired();
      try {
        const renewed = await renewOnce(jwt, req);
        const token = renewed.accessToken as string;
        return { kind: 'member', token, userId: userIdFor(token, renewed.sub), expiresAt: renewed.expiresAt as number };
      } catch (e) {
        if (!(e instanceof ReauthRequired) || req.method !== 'GET') throw e;
        console.warn('[corteza] login ended, reading as a visitor:', e.reason);
        return { kind: 'anonymous', token: await getAnonymousToken() };
      }
    }
    return { kind: 'member', token: jwt.accessToken, userId: userIdFor(jwt.accessToken, jwt.sub), expiresAt: jwt.expiresAt };
  }
  return { kind: 'anonymous', token: await getAnonymousToken() };
}

/** The Corteza user ID (digits) behind a member's login. Read from the access token's `sub`
 *  claim first: Corteza issues JWT access tokens whose `sub` is the numeric user ID, and the
 *  token is the very thing Corteza will act on. The login profile's copy of `sub` is only a
 *  fallback, since it didn't reliably hold a usable ID. This only decodes the token (it came
 *  out of our own encrypted cookie); Corteza itself rejects any forged token on use. */
function userIdFor(accessToken: string, fallback?: string): string | undefined {
  try {
    const payload = JSON.parse(Buffer.from(accessToken.split('.')[1] ?? '', 'base64url').toString('utf8'));
    if (typeof payload?.sub === 'string' && /^\d{1,20}$/.test(payload.sub)) return payload.sub;
  } catch {
    /* not a JWT we can read: fall through to the profile's value */
  }
  return typeof fallback === 'string' && /^\d{1,20}$/.test(fallback) ? fallback : undefined;
}

// ---- Member token renewal ----
//
// Deliberately NOT done in auth.ts's jwt callback: that callback also runs while
// rendering pages, where Next.js can't save cookies. If Corteza treats refresh
// tokens as single-use, a renewal there would use up the old refresh token
// without storing the new one, silently breaking the login.

// Corteza's refresh tokens are single-use: renewing deletes the old one (and the old
// access token), and a second request spending it is refused. So only /api/viewer
// renews, and the browser sends those calls one at a time (see lib/viewer.ts), which
// holds however many server instances there are. The map below is a second guard for
// requests that reach one instance together anyway.
const inFlight = new Map<string, Promise<JWT>>();

async function renewOnce(jwt: JWT, req: NextRequest): Promise<JWT> {
  const key = jwt.refreshToken;
  if (!key) {
    clearSessionCookies();
    throw new ReauthRequired('member token expired, no refresh token');
  }
  let pending = inFlight.get(key);
  if (!pending) {
    pending = refreshMemberToken(jwt).finally(() => setTimeout(() => inFlight.delete(key), 10_000));
    inFlight.set(key, pending);
  }
  try {
    const renewed = await pending;
    await saveSession(renewed, req);
    return renewed;
  } catch (e) {
    // Refused (refresh token expired after ~72h, or revoked): end the login so the
    // site stops showing the member as signed in. A server hiccup keeps the login.
    if (e instanceof ReauthRequired) clearSessionCookies();
    throw e;
  }
}

async function refreshMemberToken(jwt: JWT): Promise<JWT> {
  const id = process.env.CORTEZA_CLIENT_ID;
  const secret = process.env.CORTEZA_CLIENT_SECRET;
  const res = await fetch(`${CORTEZA}/auth/oauth2/token`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      authorization: 'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64'),
    },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: jwt.refreshToken as string }),
    cache: 'no-store',
  });
  const data = await res.json().catch(() => null);
  if (res.status >= 500) throw new Error(`Token renewal failed (HTTP ${res.status})`);
  if (!res.ok || !data?.access_token) {
    throw new ReauthRequired(`refresh failed (HTTP ${res.status}: ${data?.error ?? 'no body'})`);
  }
  return {
    ...jwt,
    accessToken: data.access_token,
    // Keep the old refresh token if Corteza didn't issue a new one.
    refreshToken: data.refresh_token ?? jwt.refreshToken,
    expiresAt: Math.floor(Date.now() / 1000) + (Number(data.expires_in) || 3600),
  };
}

// ---- Saving / ending the login cookie ----
//
// Mirrors Auth.js's own cookie naming, size limit and lifetime (30-day default
// session) so the rewritten cookie is indistinguishable from one it set itself.

const SESSION_MAX_AGE = 30 * 24 * 60 * 60;
const CHUNK_SIZE = 4096 - 160;

function isSecure(req: NextRequest) {
  return req.nextUrl.protocol === 'https:';
}

function sessionCookieName(req: NextRequest) {
  return isSecure(req) ? '__Secure-authjs.session-token' : 'authjs.session-token';
}

// Ends the website login by deleting its cookie. Auth.js splits large cookies
// into name.0, name.1, ...; every piece goes, since a stale one left behind would
// corrupt a login saved over it.
function clearSessionCookies() {
  const jar = cookies();
  for (const c of jar.getAll()) {
    if (/^(__Secure-)?authjs\.session-token(\.\d+)?$/.test(c.name)) jar.delete(c.name);
  }
}

/** Corteza refused a member's token before it was due to expire — e.g. the member
 *  was disabled or their sessions were revoked in Corteza admin. End the website
 *  login too, so they aren't left looking signed in with every write failing.
 *
 *  Close to expiry the cookie is left alone: a renewal running alongside this request
 *  removes the old access token, and clearing here could wipe out the new login. */
function rejectedMemberToken(identity: { expiresAt?: number }, when: string): never {
  if (!identity.expiresAt || identity.expiresAt - Date.now() / 1000 > 120) clearSessionCookies();
  throw new ReauthRequired(`Corteza rejected member token (401) on ${when}`);
}

async function saveSession(token: JWT, req: NextRequest) {
  const name = sessionCookieName(req);
  const value = await encode({ token, secret: process.env.AUTH_SECRET!, salt: name, maxAge: SESSION_MAX_AGE });
  const opts = { httpOnly: true, sameSite: 'lax' as const, path: '/', secure: isSecure(req), maxAge: SESSION_MAX_AGE };

  clearSessionCookies();
  const jar = cookies();
  if (value.length <= CHUNK_SIZE) {
    jar.set(name, value, opts);
  } else {
    for (let i = 0; i * CHUNK_SIZE < value.length; i++) {
      jar.set(`${name}.${i}`, value.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE), opts);
    }
  }
}

// ---- Compose API calls ----

export interface RecordValue {
  name: string;
  value: string;
}

/** Corteza's error message plus, for validation failures, what was wrong with which field
 *  (e.g. "6 issue(s) found [updateDenied: Reaction, Year]"). For server logs only. */
function describeError(error: { message?: string; details?: { kind?: string; meta?: { field?: string } }[] } | undefined, fallback: string): string {
  if (!error) return fallback;
  const parts = (error.details ?? []).map((d) => `${d.kind ?? 'issue'}: ${d.meta?.field ?? '?'}`);
  return (error.message || fallback) + (parts.length ? ` [${parts.join(', ')}]` : '');
}

function recordUrl(moduleId: string, recordId = '') {
  return `${CORTEZA}/api/compose/namespace/${DD_NAMESPACE_ID}/module/${moduleId}/record/${recordId}`;
}

/** True if the record exists and this identity can read it. */
export async function recordExists(identity: WriteIdentity, moduleId: string, recordId: string): Promise<boolean> {
  if (!/^\d{1,20}$/.test(recordId)) return false;
  const res = await fetch(recordUrl(moduleId, recordId), {
    headers: { authorization: `Bearer ${identity.token}` },
    cache: 'no-store',
  });
  if (res.status === 401 && identity.kind === 'member') rejectedMemberToken(identity, 'read');
  if (!res.ok) return false;
  const data = await res.json().catch(() => null);
  return !!data?.response?.recordID && !data?.error;
}

export interface FoundRecord {
  recordID: string;
  /** Field name to value. For a multi-value field this holds only one value: use `allValues`. */
  values: Record<string, string>;
  /** Every value, including each one of a multi-value field. Send these back on update. */
  allValues: RecordValue[];
  /** Corteza user ID of whoever created the record. For records made through the anonymous
   *  service account this is that account's ID, the same for every anonymous visitor. */
  createdBy: string;
  /** Who owns it now. Send it back on update when that isn't the person updating. */
  ownedBy?: string;
  createdAt: string | null;
  updatedAt: string | null;
  /** Corteza's own answer on whether this identity may change the record. */
  canUpdate: boolean;
  canDelete: boolean;
  /** Corteza's free-form record meta (API only, never shown in Corteza's own screens). */
  meta: Record<string, unknown>;
}

interface RawRecord {
  recordID: string;
  createdBy: string;
  ownedBy?: string;
  createdAt?: string;
  updatedAt?: string;
  values?: RecordValue[];
  canUpdateRecord?: boolean;
  canDeleteRecord?: boolean;
  meta?: Record<string, unknown> | null;
}

function toFoundRecord(r: RawRecord): FoundRecord {
  return {
    recordID: r.recordID,
    values: Object.fromEntries((r.values ?? []).map((v) => [v.name, v.value])),
    allValues: (r.values ?? []).map((v) => ({ name: v.name, value: v.value })),
    createdBy: r.createdBy,
    ownedBy: r.ownedBy,
    createdAt: r.createdAt ?? null,
    updatedAt: r.updatedAt ?? null,
    canUpdate: !!r.canUpdateRecord,
    canDelete: !!r.canDeleteRecord,
    meta: r.meta && typeof r.meta === 'object' ? r.meta : {},
  };
}

// Reads are safe to repeat, so one hiccup (a slow or briefly overloaded Corteza server, a dropped
// connection, a 502/503/504 from the proxy in front of it) is retried once before giving up.
// Each attempt is cut off after 8s so a hung server can't hold the whole page request open.
async function searchRaw(identity: WriteIdentity, moduleId: string, params: Record<string, string>) {
  const url = `${recordUrl(moduleId)}?${new URLSearchParams(params)}`;
  let token = identity.token;
  let lastError: Error = new Error('Record search failed');
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 400));
    try {
      const res = await fetch(url, {
        headers: { authorization: `Bearer ${token}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 401 && identity.kind === 'member') rejectedMemberToken(identity, 'search');
      if (res.status === 401 && identity.kind === 'anonymous') {
        // The cached service-account token was refused (revoked, or the server restarted): mint a new one.
        anonToken = null;
        token = await getAnonymousToken();
        lastError = new Error('Record search failed (HTTP 401)');
        continue;
      }
      if (res.status >= 502 && res.status <= 504) {
        lastError = new Error(`Record search failed (HTTP ${res.status})`);
        continue;
      }
      // Only unreadable JSON is swallowed here; a body that stalls or drops is thrown and retried.
      const data = await res.json().catch((e) => {
        if (e instanceof SyntaxError) return null;
        throw e;
      });
      if (!res.ok || data?.error) throw new Error(data?.error?.message || `Record search failed (HTTP ${res.status})`);
      // A cut-off reply must never pass for "no records": callers would show short lists and wrong totals.
      if (!data?.response) throw new TypeError('Record search returned an unreadable reply');
      return data.response;
    } catch (e) {
      if (e instanceof ReauthRequired) throw e;
      lastError = e as Error;
      // A real answer from Corteza (a query or permission error) won't change on retry; timeouts and network errors might.
      if (!(e instanceof DOMException) && !(e instanceof TypeError)) throw e;
    }
  }
  throw lastError;
}

/** Searches a module with a Corteza query expression, e.g. `Year=2024 AND Organization='123'`.
 *  Corteza's query language can't quote an apostrophe, so only put server-controlled or
 *  apostrophe-free values in `query`; filter anything else in code. */
export async function findRecords(
  identity: WriteIdentity,
  moduleId: string,
  query: string,
  opts: { limit?: number; sort?: string } = {},
): Promise<FoundRecord[]> {
  const params: Record<string, string> = { query, limit: String(opts.limit ?? 200) };
  if (opts.sort) params.sort = opts.sort;
  const resp = await searchRaw(identity, moduleId, params);
  return ((resp.set ?? []) as RawRecord[]).map(toFoundRecord);
}

/** Every record matching a query, following Corteza's page cursor so a long list is never
 *  silently cut off. Only use it where the number of matches is naturally small. */
export async function findAllRecords(
  identity: WriteIdentity,
  moduleId: string,
  query: string,
  sort?: string,
  pageSize = 200,
  /** Fail, rather than return a short list, once more than this many records match. */
  maxRecords = Infinity,
): Promise<FoundRecord[]> {
  const all: FoundRecord[] = [];
  let pageCursor: string | undefined;
  do {
    const params: Record<string, string> = { query, limit: String(pageSize) };
    // A cursor already carries the sort order; Corteza refuses the two together.
    if (pageCursor) params.pageCursor = pageCursor;
    else if (sort) params.sort = sort;
    const resp = await searchRaw(identity, moduleId, params);
    all.push(...((resp.set ?? []) as RawRecord[]).map(toFoundRecord));
    pageCursor = resp.filter?.nextPage || undefined;
    if (all.length > maxRecords) throw new Error(`More than ${maxRecords} records match`);
  } while (pageCursor);
  return all;
}

/** One record with its owner and permissions, or null if it doesn't exist or this identity can't read it. */
export async function readFullRecord(identity: WriteIdentity, moduleId: string, recordId: string): Promise<FoundRecord | null> {
  if (!/^\d{1,20}$/.test(recordId)) return null;
  const res = await fetch(recordUrl(moduleId, recordId), {
    headers: { authorization: `Bearer ${identity.token}` },
    cache: 'no-store',
  });
  if (res.status === 401 && identity.kind === 'member') rejectedMemberToken(identity, 'read');
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  if (!data?.response?.recordID || data?.error) return null;
  return toFoundRecord(data.response as RawRecord);
}

/** Deletes a record (Corteza keeps it as soft-deleted). Throws with Corteza's own message on failure. */
export async function deleteRecord(identity: WriteIdentity, moduleId: string, recordId: string): Promise<void> {
  const res = await fetch(recordUrl(moduleId, recordId), {
    method: 'DELETE',
    headers: { authorization: `Bearer ${identity.token}` },
    cache: 'no-store',
  });
  if (res.status === 401 && identity.kind === 'member') rejectedMemberToken(identity, 'delete');
  const data = await res.json().catch(() => null);
  if (!res.ok || data?.error) throw new Error(describeError(data?.error, `Record delete failed (HTTP ${res.status})`));
}

/** How many records match, without fetching them. */
export async function countRecords(identity: WriteIdentity, moduleId: string, query: string): Promise<number> {
  const resp = await searchRaw(identity, moduleId, { query, limit: '1', incTotal: 'true' });
  return Number(resp.filter?.total ?? 0);
}

// ---- Users ----

const HANDLE_TTL_MS = 10 * 60_000;
const handleCache = new Map<string, { handle: string | null; expiresAt: number }>();

/** A member's public handle, or null if they have none or it can't be read. Only the
 *  handle is ever returned: the user record also holds their email, which must never
 *  reach a page. Cached per server instance for 10 minutes. */
export async function lookupUserHandle(identity: WriteIdentity, userId: string): Promise<string | null> {
  if (!/^\d{1,20}$/.test(userId)) return null;
  const hit = handleCache.get(userId);
  if (hit && hit.expiresAt > Date.now()) return hit.handle;

  let handle: string | null = null;
  try {
    const res = await fetch(`${CORTEZA}/api/system/users/${userId}`, {
      headers: { authorization: `Bearer ${identity.token}` },
      cache: 'no-store',
    });
    if (res.ok) {
      const data = await res.json().catch(() => null);
      const h = data?.response?.handle;
      handle = typeof h === 'string' && h.trim() ? h.trim().slice(0, 64) : null;
    }
  } catch {
    /* a failed lookup falls back to a generic label; don't fail the whole panel */
  }
  handleCache.set(userId, { handle, expiresAt: Date.now() + HANDLE_TTL_MS });
  return handle;
}

/** Replaces a record's values. Send every field you want kept, not just the changed ones.
 *  Corteza's compose API updates with POST on the record's own URL (PUT is refused with 405).
 *  Pass `ownedBy` for a record someone else owns: without it Corteza reads the update as a change
 *  of owner and refuses it. */
export async function updateRecord(identity: WriteIdentity, moduleId: string, recordId: string, values: RecordValue[], ownedBy?: string): Promise<void> {
  const res = await fetch(recordUrl(moduleId, recordId), {
    method: 'POST',
    headers: { authorization: `Bearer ${identity.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ values, ownedBy }),
    cache: 'no-store',
  });
  if (res.status === 401 && identity.kind === 'member') rejectedMemberToken(identity, 'update');
  const data = await res.json().catch(() => null);
  if (!res.ok || data?.error) throw new Error(describeError(data?.error, `Record update failed (HTTP ${res.status})`));
}

/** One record's values (first value per field), or null if it doesn't exist or this identity can't read it. */
export async function readRecord(identity: WriteIdentity, moduleId: string, recordId: string): Promise<Record<string, string> | null> {
  if (!/^\d{1,20}$/.test(recordId)) return null;
  const res = await fetch(recordUrl(moduleId, recordId), {
    headers: { authorization: `Bearer ${identity.token}` },
    cache: 'no-store',
  });
  if (res.status === 401 && identity.kind === 'member') rejectedMemberToken(identity, 'read');
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  if (!data?.response?.recordID || data?.error) return null;
  return Object.fromEntries(((data.response.values ?? []) as { name: string; value: string }[]).map((v) => [v.name, v.value]));
}

/** Creates a record and returns its ID. Throws with Corteza's own message on failure.
 *  `meta` is Corteza's API-only record meta, e.g. a tag saying where the record came from. */
export async function createRecord(identity: WriteIdentity, moduleId: string, values: RecordValue[], meta?: Record<string, string>): Promise<string> {
  const res = await fetch(recordUrl(moduleId), {
    method: 'POST',
    headers: { authorization: `Bearer ${identity.token}`, 'content-type': 'application/json' },
    body: JSON.stringify(meta ? { values, meta } : { values }),
    cache: 'no-store',
  });
  if (res.status === 401 && identity.kind === 'member') rejectedMemberToken(identity, 'create');
  const data = await res.json().catch(() => null);
  // Corteza returns 200 with an `error` object for many failures, so check both.
  if (!res.ok || data?.error || !data?.response?.recordID) {
    throw new Error(describeError(data?.error, `Record create failed (HTTP ${res.status})`));
  }
  return data.response.recordID as string;
}
