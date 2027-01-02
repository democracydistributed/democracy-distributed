'use client';

import { createContext, useContext, useEffect } from 'react';
import { detectScale, makeFmt } from '@/lib/format';
import { defaultYear, filterByYear } from '@/lib/sankey';
import type { SankeyData } from '@/lib/types';

// The org page no longer waits for /sankey (the slowest call it makes, 1.6–2.5s)
// before sending any HTML. The server sends the header and tabs as soon as /org
// answers, then streams the chart data in when /sankey answers (see
// src/app/org/[id]/page.tsx). <SankeyDelivery> is what arrives in that stream: it
// hands the data to OrgPage through this context, and renders the plain-text
// finance summary itself so the numbers are still in the HTML for crawlers.

export interface SankeyResult {
  data: SankeyData | null;
  error: string | null;
}

interface OrgSankeyContextValue {
  /** OrgPage's setter. Must be stable (useCallback). */
  receive: (result: SankeyResult) => void;
  /** The year chip OrgPage has selected, or null before the data has arrived. */
  year: number | null;
  orgName?: string;
}

export const OrgSankeyContext = createContext<OrgSankeyContextValue | null>(null);

export function SankeyDelivery({ data, error }: SankeyResult) {
  const ctx = useContext(OrgSankeyContext);
  const receive = ctx?.receive;
  useEffect(() => {
    receive?.({ data, error });
  }, [receive, data, error]);
  if (!data || error) return null;
  // Before OrgPage has the data (on the server, and during hydration) its year is
  // null, so fall back to the same default year OrgPage will pick.
  return <FinanceSummary rawData={data} year={ctx?.year ?? defaultYear(data)} orgName={ctx?.orgName} />;
}

/** Plain-text summary of the totals the chart shows. The D3 chart is client-only,
 *  so this is what gives crawlers and AI summarizers an actual number to quote. */
export function FinanceSummary({ rawData, year, orgName }: { rawData: SankeyData; year: number | null; orgName?: string }) {
  // A 200 with nothing to chart is "no data yet" (see OrgPage's noFinancialData).
  if (!rawData.revenue && !rawData.spending) return null;
  const data = year !== null ? filterByYear(rawData, year) : rawData;
  // Scale comes from the unfiltered totals, as in OrgPage.
  const fmt = makeFmt(detectScale(rawData.revenue));
  return (
    <p style={{ fontSize: 16, color: 'var(--tm)', maxWidth: 640, margin: '0 0 20px', lineHeight: 1.6 }}>
      {orgName || 'This organization'} reports {fmt(data.revenue)} in revenue and {fmt(data.spending)} in
      spending across the records below. Explore the flow from each revenue source to where it&apos;s spent.
    </p>
  );
}
