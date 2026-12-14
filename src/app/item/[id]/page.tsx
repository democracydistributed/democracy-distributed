import type { Metadata } from 'next';
import Link from 'next/link';
import Nav from '@/components/Nav';
import Comments from '@/components/Comments';
import Footer from '@/components/Footer';
import { fetchItemServer, fetchOrgServer } from '@/lib/server-api';
import TraceWheel, { type TraceLink } from '@/components/TraceWheel';
import { fmtItemDate, stripHtml } from '@/lib/text';
import { proposalDescriptionHtml } from '@/lib/rich-text';
import ProposalDescription from '@/components/ProposalDescription';
import styles from '@/components/ItemRecord.module.css';

export async function generateMetadata({ params }: { params: { id: string } }): Promise<Metadata> {
  const data = await fetchItemServer(params.id).catch(() => null);
  if (!data) return { title: 'Item Record — Democracy Distributed' };
  const summary = stripHtml(data.plainSummary);
  return {
    title: data.subject || 'Item Record',
    description: summary ? summary.slice(0, 155) + (summary.length > 155 ? '…' : '') : `Item record${data.itemNumber ? ` ${data.itemNumber}` : ''} on Democracy Distributed.`,
  };
}

const CORTEZA_ITEM_RECORD_URL = 'https://app.democracydistributed.com/compose/ns/DD/pages/404424858932477953/record';

export default async function ItemPage({ params }: { params: { id: string } }) {
  // The gateway returns the same HTTP 500 for "doesn't exist" and "transient
  // error" — it can't tell them apart — so we show a retry-able message
  // rather than a hard notFound(), matching the original client component.
  const data = await fetchItemServer(params.id).catch(() => null);
  if (!data) {
    return (
      <div className={styles.page}>
        <Nav />
        <div className={styles.state}>Could not load this item.</div>
        <Footer />
      </div>
    );
  }

  // Description keeps its formatting, cleaned through an allow-list (src/lib/rich-text.ts).
  // Pictures from Item.Attachments go where the description says [image N] (IM-14 job 3).
  const descHtml = proposalDescriptionHtml(data.plainSummary, data.itemId || params.id, data.attachments?.length ?? 0);
  const meetings = data.meetingDiscussedIn || [];
  const projects = data.projects || [];
  const transactions = data.transactions || [];

  // Back link and accent colour come from the org this item belongs to (gateway V3.1+ sends organizationId).
  const orgId = data.organizationId || '';
  const org = orgId ? await fetchOrgServer(orgId).catch(() => null) : null;
  const isCommunity = org?.type === 'Community Group' || org?.type === 'DD Government';
  const orgHref = orgId ? `/org/${encodeURIComponent(orgId)}` : null;

  // Traces from: every suggestion behind this item (all of suggestionIds when the gateway sends them,
  // else the first one it always sent), then the vote that decided it.
  const firstSug = data.suggestion;
  const sugIds = data.suggestionIds?.length ? data.suggestionIds : firstSug?.suggestionId ? [firstSug.suggestionId] : [];
  const fromLinks: TraceLink[] = sugIds.map((id) => ({
    key: `sug-${id}`,
    kind: 'Suggestion',
    title: id === firstSug?.suggestionId ? firstSug?.subject || 'Suggestion' : '',
    suggestionId: id,
    href: orgHref ? `${orgHref}?tab=suggestions&suggestion=${encodeURIComponent(id)}` : null,
    icon: '◆',
  }));
  if (data.vote) {
    const v = data.vote;
    fromLinks.push({
      key: 'vote',
      kind: 'Vote',
      title: [v.outcome, v.yes != null || v.no != null ? `${v.yes ?? 0}–${v.no ?? 0}` : ''].filter(Boolean).join(' · ') || 'Vote',
      href: null,
      icon: '✓',
    });
  }

  // Leads to: the rule it authorized, its projects and its payments.
  const toLinks: TraceLink[] = [
    ...(data.authorizedConstitution
      ? [{
          key: 'constitution',
          kind: 'Rule',
          title: data.authorizedConstitution.name || 'Constitution',
          href: data.authorizedConstitution.id ? `/constitution/${encodeURIComponent(data.authorizedConstitution.id)}` : null,
          icon: '§',
        }]
      : []),
    ...projects.map((p) => ({
      key: `project-${p.projectId}`,
      kind: 'Project',
      title: [p.name || 'Project', p.phase ? `[${p.phase}]` : ''].filter(Boolean).join(' '),
      href: p.projectId ? `/project/${encodeURIComponent(p.projectId)}` : null,
      icon: '▲',
    })),
    ...transactions.map((t) => ({
      key: `transaction-${t.transactionId}`,
      kind: 'Payment',
      title: t.description || 'Transaction',
      href: t.transactionId ? `/transaction/${encodeURIComponent(t.transactionId)}` : null,
      icon: '$',
    })),
  ];

  return (
    <div className={styles.page}>
      <Nav />
      <div className={styles.main} data-org-type={org ? (isCommunity ? 'community' : 'gov') : undefined}>
        {/* Back to the org's Proposals (Decisions) tab — IM-17 */}
        {orgHref ? (
          <Link className="item-back" href={`${orgHref}?tab=items`}>
            ← {org?.name || 'Back to the organization'}
          </Link>
        ) : null}
        {/* Identity — all live from the Item record */}
        <div className={styles.headMeta}>
          {data.itemNumber ? <span className={styles.itemNum}>{data.itemNumber}</span> : null}
          {data.type ? <span className="tag tag-teal">{data.type}</span> : null}
          {data.status ? <span className="tag tag-teal">{data.status === 'Pending/Upcoming' ? 'Open' : data.status}</span> : null}
        </div>
        <h1 className={styles.title}>{data.subject || 'Untitled item'}</h1>
        {data.date ? <div className={styles.subDate}>{fmtItemDate(data.date)}</div> : null}

        {/* Description — Item.Description */}
        {descHtml ? (
          <div className={styles.section}>
            <div className="sec-lbl">Description</div>
            <ProposalDescription html={descHtml} />
          </div>
        ) : null}

        {/* Decided at — Meeting record(s); only rendered when present */}
        {meetings.length > 0 ? (
          <div className={styles.section}>
            <div className="sec-lbl">Decided at</div>
            {meetings.map((m, i) => {
              const meta = [fmtItemDate(m.date), m.meetingNumber ? `#${m.meetingNumber}` : '']
                .filter(Boolean)
                .join(' · ');
              return (
                <div className={styles.card} key={m.meetingId || i}>
                  <div className={styles.cardTop}>
                    <span className={styles.cardTitle}>{m.committee || 'Meeting'}</span>
                  </div>
                  {meta ? <div className={styles.cardMeta}>{meta}</div> : null}
                </div>
              );
            })}
          </div>
        ) : null}

        {/* Trace — one wheel per side, sharing the row half and half (IM-17) */}
        <div className={styles.section}>
          <div className="trace-row">
            <TraceWheel side="from" links={fromLinks} orgId={orgId || undefined} emptyLabel="Link a suggestion" emptyHref="/contribute" />
            <TraceWheel side="to" links={toLinks} emptyLabel={isCommunity ? 'Link a project' : 'Help link this record'} emptyHref="/contribute" />
          </div>
        </div>

        <div className={styles.section}>
          <Comments key={params.id} target="item" targetId={params.id} />
        </div>

        {/* Utility links — Source document (Item.Link) + Corteza record, side by side */}
        {data.link || data.itemId ? (
          <div className={styles.section} style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
            {data.link ? (
              <a className={styles.cortezaLink} href={data.link} target="_blank" rel="noopener noreferrer">
                View source document ↗
              </a>
            ) : null}
            {data.itemId ? (
              <a
                className={styles.cortezaLink}
                href={`${CORTEZA_ITEM_RECORD_URL}/${encodeURIComponent(data.itemId)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                View in Corteza ↗
              </a>
            ) : null}
          </div>
        ) : null}
      </div>
      <Footer />
    </div>
  );
}
