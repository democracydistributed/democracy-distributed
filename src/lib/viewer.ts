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
let pending: Promise<void> | null = null;
const listeners = new Set<() => void>();

function set(next: Viewer | null) {
  if (next && current && next.name === current.name && next.email === current.email) return;
  current = next;
  listeners.forEach((l) => l());
}

export function refreshViewer(): Promise<void> {
  pending ??= fetch('/api/viewer', { cache: 'no-store' })
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    })
    .then((data) => set(data?.user ?? null))
    // Couldn't tell: keep what we had, or show logged out until the next check.
    .catch(() => {
      if (current === undefined) set(null);
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

/** Sent with every write while the page shows a member, so the server refuses it if the login
 *  has since ended instead of saving it as anonymous. */
export const MEMBER_HEADER = 'x-dd-member';

export function memberHeaders(): Record<string, string> {
  return current ? { [MEMBER_HEADER]: '1' } : {};
}

/** Call with the response to anything that writes: a 401 may mean the login has just ended,
 *  so ask again and let the page switch to signed out. */
export function noteAuthStatus(res: Response) {
  if (res.status === 401) void refreshViewer();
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
