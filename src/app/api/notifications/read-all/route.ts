import { NextRequest } from 'next/server';
import { asMember } from '@/lib/notifications-route';
import { markAllRead } from '@/lib/notifications-server';

export const dynamic = 'force-dynamic';

export function POST(req: NextRequest) {
  return asMember(req, 'mark all read', async (member) => {
    await markAllRead(member);
    return {};
  });
}
