import { NextRequest } from 'next/server';
import { asMember } from '@/lib/notifications-route';
import { loadNotifications } from '@/lib/notifications-server';

export const dynamic = 'force-dynamic';

export function GET(req: NextRequest) {
  return asMember(req, 'list', loadNotifications);
}
