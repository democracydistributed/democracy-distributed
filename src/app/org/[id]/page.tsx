import type { Metadata } from 'next';
import { Suspense } from 'react';
import OrgPage from '@/components/OrgPage';
import { SankeyDelivery } from '@/components/OrgSankeyStream';
import { fetchOrgServer, fetchSankeyServer } from '@/lib/server-api';
import { TORONTO_2024_DATA } from '@/lib/toronto';
import { stripHtml } from '@/lib/text';
import { SITE_URL } from '@/lib/site';
import type { OrgData, SankeyData } from '@/lib/types';

export async function generateMetadata({ params }: { params: { id: string } }): Promise<Metadata> {
  const org = await fetchOrgServer(params.id).catch(() => null);
  if (!org?.name) return { title: 'Organization — Democracy Distributed' };
  const description = org.description
    ? stripHtml(org.description).slice(0, 155)
    : `Explore ${org.name}'s budget, decisions, and projects — traced from vote to invoice on Democracy Distributed.`;
  return {
    title: org.name,
    description,
    openGraph: { title: `${org.name} — Democracy Distributed`, description },
  };
}

// Community orgs (and DD's own governing bodies) open on Suggestions, not Finances.
function isCommunityOrg(org: OrgData | null): boolean {
  return org?.type === 'Community Group' || org?.type === 'DD Government';
}

function datasetJsonLd(org: OrgData, orgId: string, year?: number) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Dataset',
    name: `${org.name} — Government Spending & Decisions Dataset`,
    description: org.description
      ? stripHtml(org.description).slice(0, 300)
      : `Government finances, council decisions, and funded projects for ${org.name}, traced from vote to invoice.`,
    url: `${SITE_URL}/org/${orgId}`,
    ...(year ? { temporalCoverage: String(year) } : {}),
    ...(org.jurisdiction ? { spatialCoverage: org.jurisdiction } : {}),
    creator: { '@type': 'Organization', name: 'Democracy Distributed' },
    keywords: ['government spending', 'civic accountability', 'municipal finance', 'open data', org.jurisdiction].filter(Boolean),
  };
}

function JsonLd({ data }: { data: object }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }} />;
}

// Streamed in after the header and tabs are already on screen: waits for /sankey,
// then hands the data to OrgPage (see OrgSankeyStream.tsx).
async function SankeyStream({ orgId, org, demo }: { orgId: string; org: OrgData | null; demo: boolean }) {
  const result: { data: SankeyData | null; error: string | null } = demo
    ? { data: TORONTO_2024_DATA as SankeyData, error: null }
    : await fetchSankeyServer(orgId)
        .then((data) => ({ data, error: null }))
        .catch((e: Error) => ({ data: null, error: e.message }));
  return (
    <>
      <SankeyDelivery data={result.data} error={result.error} />
      {org?.name ? <JsonLd data={datasetJsonLd(org, orgId, result.data?.year)} /> : null}
    </>
  );
}

export default async function OrgRoutePage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { org?: string; tab?: string };
}) {
  const orgId = params.id;

  // The page used to wait for both /org and /sankey before sending anything, so it
  // was as slow as /sankey (1.6–2.5s), even on tabs that don't show the chart. Now
  // only /org holds it up (generateMetadata needs it anyway, and Next reuses that
  // fetch); the chart data streams in behind it.
  const org = await fetchOrgServer(orgId).catch(() => null as OrgData | null);

  const demo = searchParams.org === 'toronto';
  // Community orgs land on Suggestions, so don't make Corteza build their chart on
  // every visit. OrgPage fetches it when someone opens Finances. A ?tab=finances
  // link still gets it from the server.
  const streamSankey = demo || !isCommunityOrg(org) || searchParams.tab === 'finances';

  return (
    <>
      <OrgPage
        orgId={orgId}
        initialOrg={org}
        sankeyMode={streamSankey ? 'stream' : 'client'}
        sankeySlot={
          streamSankey ? (
            <Suspense fallback={null}>
              <SankeyStream orgId={orgId} org={org} demo={demo} />
            </Suspense>
          ) : undefined
        }
      />
      {!streamSankey && org?.name ? <JsonLd data={datasetJsonLd(org, orgId)} /> : null}
    </>
  );
}
