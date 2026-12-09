import { NextRequest } from 'next/server';
import { serveAttachmentImage } from '@/lib/attachment-image';

// Serves an org's coverPhoto (a Corteza File-field attachment) to anyone, through the
// shared helper in src/lib/attachment-image.ts (anonymous account, images only).

export const dynamic = 'force-dynamic';

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  // Attachment IDs are immutable (a new upload gets a new ID), so cache hard.
  // max-age is the browser; s-maxage lets Vercel's CDN keep a shared copy too.
  return serveAttachmentImage(params.id, 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800');
}
