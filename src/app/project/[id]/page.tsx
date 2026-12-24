import type { Metadata } from 'next';
import Link from 'next/link';
import Nav from '@/components/Nav';
import Bidding from '@/components/Bidding';
import Comments from '@/components/Comments';
import { StartDate, awardedAmount } from '@/components/ProjectFacts';
import Footer from '@/components/Footer';
import TraceWheel, { type TraceLink } from '@/components/TraceWheel';
import { fetchOrgServer, fetchProjectServer } from '@/lib/server-api';
import { getAnonymousToken, readRecord } from '@/lib/corteza-write';
import { DEPARTMENT_MODULE_ID } from '@/lib/suggestion-departments';
import { fmtItemDate, stripHtml } from '@/lib/text';
import styles from '@/components/ItemRecord.module.css';

const PROJECT_MODULE_ID = '400783829086568449';
const CORTEZA_PROJECT_RECORD_URL = 'https://app.democracydistributed.com/compose/ns/DD/pages/400783829088927745/record';

function money(n: number | null | undefined): string {
  if (n == null || isNaN(n)) return '';
  return '$' + n.toLocaleString('en-CA');
}

export async function generateMetadata({ params }: { params: { id: string } }): Promise<Metadata> {
  const data = await fetchProjectServer(params.id).catch(() => null);
  if (!data) return { title: 'Project Record — Democracy Distributed' };
  const summary = stripHtml(data.description);
  return {
    title: data.name || 'Project Record',
    description: summary ? summary.slice(0, 155) + (summary.length > 155 ? '…' : '') : `Project record on Democracy Distributed.`,
  };
}

export default async function ProjectPage({ params }: { params: { id: string } }) {
  // The gateway returns the same HTTP 500 for "doesn't exist" and "transient
  // error" — it can't tell them apart — so we show a retry-able message
  // rather than a hard notFound(), matching the original client component.
  const data = await fetchProjectServer(params.id).catch(() => null);
  if (!data) {
    return (
      <div className={styles.page}>
        <Nav />
        <div className={styles.state}>Could not load this project.</div>
        <Footer />
      </div>
    );
  }

  // The gateway doesn't say which organization owns the project, or give its department or start
  // date, so those are read from the record. Public read as the anonymous account; a failure just
  // leaves them off the page.
  const who = { kind: 'anonymous' as const, token: await getAnonymousToken() };
  const record = await readRecord(who, PROJECT_MODULE_ID, params.id).catch(() => null);
  const orgId = record?.Organization && /^\d{1,20}$/.test(record.Organization) ? record.Organization : '';
  const department = record?.Department
    ? await readRecord(who, DEPARTMENT_MODULE_ID, record.Department)
        .then((d) => d?.Department_Name || null)
        .catch(() => null)
    : null;
  const org = orgId ? await fetchOrgServer(orgId).catch(() => null) : null;
  const isCommunity = org?.type === 'Community Group' || org?.type === 'DD Government';
  const orgHref = orgId ? `/org/${encodeURIComponent(orgId)}` : null;

  const summary = stripHtml(data.description);
  // Awarded amounts are for government orgs only, so an org that couldn't be read shows none.
  const awarded = org && !isCommunity ? awardedAmount(record?.Financial_Reward, record?.Currency) : null;
  const item = data.authorizingItem;
  const ledger = data.ledgerEntries || [];

  const fromLinks: TraceLink[] =
    item && item.itemId
      ? [{
          key: `item-${item.itemId}`,
          kind: 'Decision',
          title: item.subject || item.itemNumber || 'Item',
          href: `/item/${encodeURIComponent(item.itemId)}`,
          icon: '◆',
        }]
      : [];
  const toLinks: TraceLink[] = ledger.map((l, i) => ({
    key: `payment-${l.ledgerId || i}`,
    kind: 'Payment',
    title: l.description || 'Ledger entry',
    href: l.ledgerId ? `/transaction/${encodeURIComponent(l.ledgerId)}` : null,
    icon: '$',
  }));

  return (
    <div className={styles.page}>
      <Nav />
      <div className={styles.main} data-org-type={org ? (isCommunity ? 'community' : 'gov') : undefined}>
        {/* Back to the org's Projects tab, same as the item record */}
        {orgHref ? (
          <Link className="item-back" href={`${orgHref}?tab=projects`}>
            ← {org?.name || 'Back to the organization'}
          </Link>
        ) : null}

        {/* Identity — all live from the Project record */}
        <div className="proj-hd">
          <div>
            <h1 className={styles.title}>{data.name || 'Untitled project'}</h1>
            {department ? (
              <span className="pj-dom pj-page-dept" style={{ color: 'var(--dom-engineering)' }}>
                {department}
              </span>
            ) : null}
          </div>
          {awarded ? (
            <div className="pj-award pj-page-award">
              <div className="pj-award-amt">{awarded.full}</div>
              <div className="pj-award-lbl">Awarded amount</div>
            </div>
          ) : null}
        </div>
        <div className="pj-foot pj-page-facts">
          {data.status ? <span className="pj-status pj-foot-status">{data.status}</span> : null}
          <StartDate date={record?.Start_Date} />
          {data.priority ? <span>{data.priority} priority</span> : null}
        </div>

        {/* Description — Project.Description */}
        {summary ? (
          <div className={styles.section}>
            <div className="sec-lbl">Description</div>
            <p className={styles.desc}>{summary}</p>
          </div>
        ) : null}

        {/* Bidding — read from the Procurement Requests linked to this project; renders nothing without one */}
        {data.projectId ? <Bidding key={data.projectId} projectId={data.projectId} labelClass="sec-lbl" /> : null}

        {/* Trace: one wheel per side, same as the item record. From = the authorizing item; to = payments. */}
        <div className={styles.section}>
          <div className="trace-row">
            <TraceWheel side="from" links={fromLinks} emptyLabel="Link a decision" emptyHref="/contribute" />
            <TraceWheel side="to" links={toLinks} emptyLabel="Link a payment" emptyHref="/contribute" />
          </div>
        </div>

        {/* Money traced — Ledger entries where Ledger.Project = this project */}
        <div className={styles.section}>
          <div className="sec-lbl">Money traced</div>
          {ledger.length > 0 ? (
            <>
              {data.totalSpent != null ? (
                <div className={styles.projFoot} style={{ marginTop: 0, marginBottom: 12 }}>
                  <span>
                    Total traced <b>{money(data.totalSpent)}</b>
                  </span>
                </div>
              ) : null}
              {ledger.map((l, i) => (
                <div className={styles.card} key={l.ledgerId || i}>
                  <div className={styles.cardTop}>
                    <span className={styles.cardTitle}>{l.description || 'Ledger entry'}</span>
                    {l.amount != null ? <span className={styles.cardTitle}>{money(l.amount)}</span> : null}
                  </div>
                  {l.date ? <div className={styles.cardMeta}>{fmtItemDate(l.date)}</div> : null}
                </div>
              ))}
            </>
          ) : (
            <p className={styles.emptyNote}>No money traced to this project yet.</p>
          )}
        </div>

        <div className={styles.section}>
          <Comments key={params.id} target="project" targetId={params.id} />
        </div>

        {data.projectId ? (
          <div className={styles.section}>
            <a
              className={styles.cortezaLink}
              href={`${CORTEZA_PROJECT_RECORD_URL}/${encodeURIComponent(data.projectId)}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              View in Corteza ↗
            </a>
          </div>
        ) : null}
      </div>
      <Footer />
    </div>
  );
}
