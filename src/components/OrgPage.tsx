'use client';

import dynamic from 'next/dynamic';
import { useEffect, useMemo, useState } from 'react';
import Nav from './Nav';
import Footer from './Footer';
import PageHeader from './PageHeader';
import Drawer from './Drawer';
import MobileSankeySummary from './MobileSankeySummary';
import FinancesEmptyState from './FinancesEmptyState';
import { useTheme } from '@/context/ThemeContext';
import { useDrawer } from '@/hooks/useDrawer';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useTabKeys } from '@/hooks/useTabKeys';
import { detectScale, makeFmt } from '@/lib/format';
import { defaultYear, filterByYear, listYears } from '@/lib/sankey';
import type { OrgData, SankeyData } from '@/lib/types';
import ItemsTab from './tabs/ItemsTab';
import ProjectsTab from './tabs/ProjectsTab';
import PeopleTab from './tabs/PeopleTab';
import SuggestionsTab from './tabs/SuggestionsTab';
import ActivityTab from './tabs/ActivityTab';

// D3 reads window during render, so keep the chart client-only.
const SankeyChart = dynamic(() => import('./SankeyChart'), { ssr: false });

type Tab = 'finances' | 'suggestions' | 'items' | 'rules' | 'projects' | 'people' | 'activity';

const GOV_TABS: { id: Tab; label: string }[] = [
  { id: 'finances', label: 'Finances' },
  { id: 'items', label: 'Decisions' },
  { id: 'projects', label: 'Projects' },
  { id: 'people', label: 'People' },
];

// Community Group orgs get two extra tabs (Suggestions, Rules) in a
// different order — see Org Page.dc.html in the mockup folder.
const COMMUNITY_TABS: { id: Tab; label: string }[] = [
  { id: 'suggestions', label: 'Suggestions' },
  { id: 'items', label: 'Proposals' },
  { id: 'projects', label: 'Projects' },
  { id: 'finances', label: 'Finances' },
  { id: 'rules', label: 'Rules' },
  { id: 'people', label: 'People' },
  { id: 'activity', label: 'Activity' },
];

interface Props {
  orgId: string;
  initialOrg: OrgData | null;
  initialSankey: SankeyData | null;
  initialError: string | null;
}

export default function OrgPage({ orgId, initialOrg, initialSankey, initialError }: Props) {
  const { theme } = useTheme();
  const drawer = useDrawer();
  const isMobile = useIsMobile();
  const [showFullChart, setShowFullChart] = useState(false);

  // The first tab in the bar is the default: Suggestions for community-style
  // orgs, Finances for the rest.
  const isCommunityInitial = initialOrg?.type === 'Community Group' || initialOrg?.type === 'DD Government';
  const defaultTab: Tab = (isCommunityInitial ? COMMUNITY_TABS : GOV_TABS)[0].id;
  const [activeTab, setActiveTab] = useState<Tab>(defaultTab);
  // Tabs are lazy-loaded: a pane mounts (and fetches) only once visited.
  const [visited, setVisited] = useState<Set<Tab>>(() => new Set<Tab>([defaultTab]));
  const [org] = useState<OrgData | null>(initialOrg);
  const [rawData] = useState<SankeyData | null>(initialSankey);
  const [error] = useState<string | null>(initialError);

  // 'DD Government' covers Democracy Distributed's own internal/POD-governed
  // bodies (e.g. DD Central Government) — those get the community layout
  // too, same as an actual Community Group org. Everything else (the real
  // government orgs being tracked, e.g. "Local Government") keeps the
  // original finance-transparency layout.
  const isCommunity = org?.type === 'Community Group' || org?.type === 'DD Government';
  const TABS = isCommunity ? COMMUNITY_TABS : GOV_TABS;

  // Org/sankey data is fetched server-side and handed in as props — this is
  // what makes the page's real content (not a "Loading…" shell) visible to
  // crawlers that don't execute JS. Only the document title is a client effect.
  useEffect(() => {
    if (org?.name) document.title = `${org.name} — Democracy Distributed`;
  }, [org]);

  // Year chips: the payload holds every year; filtering is client-side (see
  // filterByYear). `year === null` only when there are no dated entries. Data without dated entries
  // (e.g. ?org=toronto demo data) yields no chips and is shown unfiltered.
  const years = useMemo(() => (rawData ? listYears(rawData) : []), [rawData]);
  const [year, setYear] = useState<number | null>(() => (initialSankey ? defaultYear(initialSankey) : null));
  const data = useMemo(() => (rawData && year !== null ? filterByYear(rawData, year) : rawData), [rawData, year]);

  // A 200 with nothing to chart (org has no treasury account, no budget
  // categories, or no categorized entries) is "no data yet", not an error.
  const noFinancialData = !!rawData && !rawData.revenue && !rawData.spending;

  // Scale comes from the unfiltered totals: a near-empty year (e.g. $10 of
  // revenue) would otherwise trip detectScale's "already in billions" guess.
  const fmt = useMemo(() => makeFmt(rawData ? detectScale(rawData.revenue) : false), [rawData]);

  // Deep link (?tab=suggestions): open that tab on arrival.
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    const match = TABS.find((x) => x.id === t);
    if (match) openTab(match.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function openTab(id: Tab) {
    setActiveTab(id);
    setVisited((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  }

  const tabKeys = useTabKeys<Tab>(TABS.map((t) => t.id), activeTab, openTab);

  return (
    <>
      <div data-org-type={isCommunity ? 'community' : 'gov'} style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
      <Nav />
      <PageHeader org={org} orgId={orgId} />

      <div className="tab-bar" role="tablist" aria-label="Page sections" onKeyDown={tabKeys.onKeyDown}>
        {TABS.map((t) => (
          <button key={t.id} role="tab" id={`tab-${t.id}`} aria-selected={activeTab === t.id} aria-controls={`panel-${t.id}`} tabIndex={tabKeys.tabIndex(t.id)} className={`tab${activeTab === t.id ? ' active' : ''}`} onClick={() => openTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="content" style={{ flex: '1 0 auto' }}>
        {/* FINANCES */}
        <div className={`tab-pane${activeTab === 'finances' ? ' active' : ''}`} role="tabpanel" id="panel-finances" aria-labelledby="tab-finances">
          <div className="fin-top">
            <div>
              <div className="fin-title">Follow the money. Have your say.</div>
            </div>
          </div>
          {data && !noFinancialData ? (
            // Plain-text summary of the same totals the chart visualizes — the
            // D3 Sankey below is client-only (it reads `window`), so this is
            // what gives crawlers and AI summarizers an actual number to quote.
            <p style={{ fontSize: 16, color: 'var(--tm)', maxWidth: 640, margin: '0 0 20px', lineHeight: 1.6 }}>
              {org?.name || 'This organization'} reports {fmt(data.revenue)} in revenue and {fmt(data.spending)} in
              spending across the records below. Explore the flow from each revenue source to where it&apos;s spent.
            </p>
          ) : null}
          <div className="sankey-card">
            {years.length ? (
              <div className="sankey-years" role="group" aria-label="Filter by year">
                {years.map((y) => (
                  <button key={y} type="button" className={`pj-chip${year === y ? ' on' : ''}`} aria-pressed={year === y} onClick={() => setYear(y)}>
                    {y}
                  </button>
                ))}
              </div>
            ) : null}
            {error || noFinancialData ? null : <div className="sankey-hint">Click any node to trace transactions</div>}
            {error ? (
              <div className="sankey-error">
                <span className="err-title">⚠ Failed to load financial data</span>
                <br />
                <span className="err-msg">{error}</span>
                <br />
                <span className="err-tip">Tip: add ?org=toronto to URL to load demo data</span>
              </div>
            ) : noFinancialData ? (
              <FinancesEmptyState orgId={orgId} orgName={org?.name} />
            ) : data ? (
              isMobile && !showFullChart ? (
                <MobileSankeySummary
                  data={data}
                  fmt={fmt}
                  onOpenNode={drawer.openNode}
                  onViewFullChart={() => setShowFullChart(true)}
                />
              ) : (
                <SankeyChart data={data} fmt={fmt} theme={theme} onOpenNode={drawer.openNode} />
              )
            ) : (
              <div className="sankey-wrap">
                <div style={{ padding: '40px', fontFamily: "'DM Mono',monospace", fontSize: '12px', color: 'var(--tm)' }}>Loading financial data…</div>
              </div>
            )}
          </div>
          <div className="cs">
            <div className="cs-txt">
              <h4>Know something we don&apos;t?</h4>
              <p>Add a missing transaction, correct a vote outcome, or link a project to its source item.</p>
            </div>
            <a href="/contribute" className="cs-btn">
              Contribute Data →
            </a>
          </div>
        </div>

        {/* SUGGESTIONS (Community Group orgs only) */}
        {isCommunity ? (
          <div className={`tab-pane${activeTab === 'suggestions' ? ' active' : ''}`} role="tabpanel" id="panel-suggestions" aria-labelledby="tab-suggestions">
            {visited.has('suggestions') ? <SuggestionsTab orgId={orgId} /> : null}
          </div>
        ) : null}

        {/* ITEMS */}
        <div className={`tab-pane${activeTab === 'items' ? ' active' : ''}`} role="tabpanel" id="panel-items" aria-labelledby="tab-items">{visited.has('items') ? <ItemsTab orgId={orgId} isCommunity={isCommunity} /> : null}</div>

        {/* RULES (Community Group orgs only) */}
        {isCommunity ? (
          <div className={`tab-pane${activeTab === 'rules' ? ' active' : ''}`} role="tabpanel" id="panel-rules" aria-labelledby="tab-rules">
            <div className="items-state">Rules are on their way to this page.</div>
          </div>
        ) : null}

        {/* PROJECTS */}
        <div className={`tab-pane${activeTab === 'projects' ? ' active' : ''}`} role="tabpanel" id="panel-projects" aria-labelledby="tab-projects">{visited.has('projects') ? <ProjectsTab orgId={orgId} fmt={fmt} isCommunity={isCommunity} /> : null}</div>

        {/* PEOPLE */}
        <div className={`tab-pane${activeTab === 'people' ? ' active' : ''}`} role="tabpanel" id="panel-people" aria-labelledby="tab-people">{visited.has('people') ? <PeopleTab orgId={orgId} isCommunity={isCommunity} /> : null}</div>

        {/* ACTIVITY (Community Group orgs only) */}
        {isCommunity ? (
          <div className={`tab-pane${activeTab === 'activity' ? ' active' : ''}`} role="tabpanel" id="panel-activity" aria-labelledby="tab-activity">
            {visited.has('activity') ? <ActivityTab orgId={orgId} /> : null}
          </div>
        ) : null}
      </div>

      <Footer />
      </div>

      <Drawer
        stack={drawer.stack}
        isOpen={drawer.isOpen}
        fmt={fmt}
        orgId={orgId}
        year={year}
        onBack={drawer.back}
        onClose={drawer.close}
        onDrill={drawer.drill}
        onTrace={drawer.trace}
      />
    </>
  );
}
