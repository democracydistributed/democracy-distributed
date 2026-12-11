import { NextRequest, NextResponse } from 'next/server';
import { creatorLabels } from '@/lib/creator-label';
import { fetchItemServer } from '@/lib/server-api';
import { proposalDescriptionHtml } from '@/lib/rich-text';

// The proposal side panel's data: the /item record plus its description already formatted
// exactly as the proposal page formats it (cleaned rich text, pictures in place). The cleaning
// runs here on the server, so the browser never loads the HTML cleaner.

export const dynamic = 'force-dynamic';

export async function GET(_req: NextRequest, { params }: { params: { itemId: string } }) {
  const { itemId } = params;
  if (!/^\d{1,20}$/.test(itemId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const record = await fetchItemServer(itemId).catch(() => null);
  if (!record) return NextResponse.json({ error: 'Could not load this item' }, { status: 502 });

  // Who created it, shown in the panel's detail row: a handle, never an email or the raw ID.
  const labels = await creatorLabels([record.createdBy]);
  record.author = (record.createdBy && labels.get(record.createdBy)) || null;

  const descriptionHtml = proposalDescriptionHtml(record.plainSummary, record.itemId || itemId, record.attachments?.length ?? 0);
  // Same rule as the gateway proxy: the browser never caches gateway data on its own.
  return NextResponse.json({ record, descriptionHtml }, { headers: { 'Cache-Control': 'no-store' } });
}
