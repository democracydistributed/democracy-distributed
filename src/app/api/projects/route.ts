import { NextRequest, NextResponse } from 'next/server';
import { creatorLabels } from '@/lib/creator-label';
import { fetchProjectsServer } from '@/lib/server-api';

// The org page's Projects tab: the /projects gateway response plus each project's creator,
// turned from a Corteza user ID into a handle here on the server (the same way suggestion
// authors are), so the project panel can show and link the person.

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const orgId = (req.nextUrl.searchParams.get('orgId') ?? '').trim();
  if (!/^\d{1,20}$/.test(orgId)) return NextResponse.json({ error: 'Unknown organization' }, { status: 400 });

  const data = await fetchProjectsServer(orgId).catch((e) => {
    console.error('[api/projects] gateway read failed:', e);
    return null;
  });
  if (!data) return NextResponse.json({ error: 'Could not load projects' }, { status: 502 });

  const labels = await creatorLabels(data.projects.map((p) => p.createdBy));
  const projects = data.projects.map((p) => ({ ...p, author: (p.createdBy && labels.get(p.createdBy)) || null }));
  // Same rule as the gateway proxy: the browser never caches gateway data on its own.
  return NextResponse.json({ ...data, projects }, { headers: { 'Cache-Control': 'no-store' } });
}
