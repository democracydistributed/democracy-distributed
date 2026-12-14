import { NextRequest, NextResponse } from 'next/server';
import { asMember } from '@/lib/notifications-route';
import { openNotification } from '@/lib/notifications-server';

// Marks one notification read and returns where it leads.

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,20}$/.test(id)) return NextResponse.json({ ok: false, error: 'Unknown notification' }, { status: 400 });
  return asMember(req, 'open', (member) => openNotification(member, id));
}
