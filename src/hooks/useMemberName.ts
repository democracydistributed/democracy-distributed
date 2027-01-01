'use client';

import { useViewer } from '@/lib/viewer';

/** Who's logged in, for forms that need to know: the member's display name, `null` if
 *  logged out, `undefined` while still checking. */
export function useMemberName(): string | null | undefined {
  const viewer = useViewer();
  return viewer ? viewer.name || viewer.email || 'your account' : viewer;
}
