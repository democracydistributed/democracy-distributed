'use client';

import { useEffect, useSyncExternalStore } from 'react';

// Who the page is showing as signed in, shared by everything that cares (the nav menu, the
// suggestion forms, comments) so they always agree. Asks /api/viewer, which only says
// "signed in" while the Corteza login behind the website login still works.

export interface Viewer {
  name: string | null;
  email: string | null;
}

// undefined = not asked yet, null = logged out. Kept at module level so moving between
// pages (each mounts its own nav) shows the right avatar immediately instead of flashing.
let current: Viewer | null | undefined;
// Renewing a login uses up its refresh token, so calls to /api/viewer (the one route that
// renews) go one at a time: `queue` within this page, the Web Lock across tabs.
let queue: Promise<unknown> = Promise.resolve();
// A check that hasn't been sent yet, which later callers can share.
let waiting: Promise<boolean> | null = null;
const listeners = new Set<() => void>();

function set(next: Viewer | null) {
  if (next && current && next.name === current.name && next.email === current.email) return;
  current = next;
  listeners.forEach((l) => l());
}

function oneAtATime<T>(run: () => Promise<T>): Promise<T> {
  const next = queue.then(async (): Promise<T> => (navigator.locks ? await navigator.locks.request('dd-session', run) : await run()));
  queue = next.catch(() => {});
  return next;
}

/** False if the server couldn't tell. */
function checkViewer(): Promise<boolean> {
  // keepalive: if the member leaves the page mid-renewal, the new cookie still arrives.
  return fetch('/api/viewer', { cache: 'no-store', keepalive: true })
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    })
    .then((data) => {
      set(data?.user ?? null);
      return true;
    })
    // Couldn't tell: keep what we had, or show logged out until the next check.
    .catch(() => {
      if (current === undefined) set(null);
      return false;
    });
}

export function refreshViewer(): Promise<boolean> {
  waiting ??= oneAtATime(() => {
    // Sent now: a caller from here on needs a newer answer than this one.
    waiting = null;
    return checkViewer();
  }).catch(() => {
    waiting = null;
    return false;
  });
  return waiting;
}

/** Sent with every write while the page shows a member, so the server refuses it if the login
 *  has since ended instead of saving it as anonymous. */
export const MEMBER_HEADER = 'x-dd-member';

/** Set by the server (reauthResponse in lib/corteza-write.ts) when it did nothing because the
 *  login is due for renewal. Any other 401 is never retried: part of a write may have happened. */
const RENEW_HEADER = 'x-dd-renew';

/** fetch for every route of ours that depends on the login. When asked to, renews through
 *  /api/viewer and sends the request once more: a read even if the login has ended (as a
 *  visitor), a write only if the member is still signed in. Re-checks who is signed in after a 401. */
export async function memberFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const write = !!init.method && init.method !== 'GET';
  const asMember = { ...init.headers, [MEMBER_HEADER]: '1' };
  const request: RequestInit = { ...init, cache: 'no-store', headers: write && current ? asMember : init.headers };
  let res = await fetch(url, request);
  if (res.headers.get(RENEW_HEADER)) {
    if (!(await refreshViewer())) {
      return new Response(JSON.stringify({ ok: false, error: 'Could not check your login. Please try again.' }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      });
    }
    // The login has ended: hand back the 401 rather than send a write without it.
    if (write && !current) return res;
    // The header also has the server refuse the write if the login ends before it arrives.
    res = await fetch(url, write ? { ...request, headers: asMember } : request);
  }
  if (res.status === 401) void refreshViewer();
  return res;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useViewer(): Viewer | null | undefined {
  const viewer = useSyncExternalStore(subscribe, () => current, () => undefined);
  useEffect(() => {
    void refreshViewer();
  }, []);
  return viewer;
}
