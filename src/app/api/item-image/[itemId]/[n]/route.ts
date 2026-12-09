import { NextRequest, NextResponse } from 'next/server';
import { fetchItemServer } from '@/lib/server-api';
import { serveAttachmentImage } from '@/lib/attachment-image';

// Serves picture N of a proposal (Item.Attachments, in upload order), for the
// [image N] markers on the proposal page (IM-14 job 3).
//
// The URL names the proposal and a position, never a raw attachment ID, so this can
// only ever serve a picture that is attached to a proposal the public /item data
// already shows. Images only (see attachment-image.ts).

export const dynamic = 'force-dynamic';

const MAX_PICTURES = 50;

export async function GET(_req: NextRequest, { params }: { params: { itemId: string; n: string } }) {
  const { itemId, n } = params;
  if (!/^\d{1,20}$/.test(itemId) || !/^\d{1,2}$/.test(n)) return new NextResponse('Not found', { status: 404 });
  const index = Number(n) - 1;
  if (index < 0 || index >= MAX_PICTURES) return new NextResponse('Not found', { status: 404 });

  const item = await fetchItemServer(itemId).catch(() => null);
  const attachmentId = item?.attachments?.[index];
  if (!attachmentId) return new NextResponse('Not found', { status: 404 });

  // Picture N can change if the proposal's attachments are edited, so cache for
  // minutes in the browser and an hour at the CDN, not forever.
  return serveAttachmentImage(String(attachmentId), 'public, max-age=600, s-maxage=3600, stale-while-revalidate=86400');
}
