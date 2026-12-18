'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  formatAmount,
  isWon,
  type BidRow,
  type BiddingResponse,
  type BiddingSummaryMap,
  type RequestBox,
} from '@/lib/bidding';
import styles from './Bidding.module.css';

const OPEN_LIMIT = 10; // more bids than this and the list starts short
const OTHERS_SHOWN = 3; // ...with this many non-winners beside the winners

// "2023-07-05" is a calendar date, not a moment: reading it as UTC would show the day before in Toronto.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function day(s: string | null): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s ?? '');
  if (!m) return null;
  return `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`;
}

function Pill({ status }: { status: string | null }) {
  if (!status) return null;
  const s = status.trim().toLowerCase();
  const cls = s === 'won' ? styles.pillWon : s === 'bid received' ? styles.pillDashed : '';
  return <span className={`${styles.pill} ${cls}`}>{status}</span>;
}

function BidLine({ b, currency, showPrice }: { b: BidRow; currency: string | null; showPrice: boolean }) {
  return (
    <li className={`${styles.row} ${showPrice ? '' : styles.rowNoPrice}`}>
      {b.orgId ? (
        <Link className={styles.rowLink} href={`/org/${encodeURIComponent(b.orgId)}`}>
          {b.name}
        </Link>
      ) : (
        <span className={styles.name}>
          {b.name}
          {b.hidden ? <span className={styles.hiddenTag}>Hidden from the public</span> : null}
        </span>
      )}
      <Pill status={b.status} />
      {showPrice ? (
        b.amount != null ? (
          <span className={styles.amt}>{formatAmount(b.amount, currency)}</span>
        ) : (
          <span className={`${styles.amt} ${styles.amtNone}`}>Not published</span>
        )
      ) : null}
    </li>
  );
}

function Box({ r, heading }: { r: RequestBox; heading: boolean }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);

  const winners = r.bids.filter((b) => isWon(b.status));
  const n = r.bids.length;
  const anyPrice = r.bids.some((b) => b.amount != null);
  const lead = winners[0];
  // Several winners: add up only the prices the City published, and say how many that covers.
  const pricedWinners = winners.filter((w) => w.amount != null);
  const leadPrice = pricedWinners.length > 0 ? pricedWinners.reduce((sum, w) => sum + (w.amount as number), 0) : null;
  const partial = winners.length > 1 && pricedWinners.length < winners.length;

  const long = n > OPEN_LIMIT;
  const shown = long && !all ? [...winners, ...r.bids.filter((b) => !isWon(b.status)).slice(0, OTHERS_SHOWN)] : r.bids;
  const hiddenCount = n - shown.length;

  const dates = [day(r.start), day(r.end)].filter(Boolean).join(' – ');
  const facts = [r.type, r.status, dates].filter(Boolean).join(' · ');
  const doc = r.docNumber ? `City doc ${r.docNumber}` : null;
  const docEl = doc ? (
    r.sourceLink ? (
      <a className={styles.doc} href={r.sourceLink} target="_blank" rel="noopener noreferrer">
        {doc} ↗
      </a>
    ) : (
      <span className={`${styles.doc} ${styles.docPlain}`}>{doc}</span>
    )
  ) : (
    <span />
  );

  const details = (
    <div className={styles.detail}>
      {facts ? <div className={styles.facts}>{facts}</div> : null}
      {r.title ? <div className={styles.title}>{r.title}</div> : null}
      {n > 0 && !anyPrice ? <p className={styles.noPrices}>The City didn’t publish prices for these bids.</p> : null}
      {n > 0 ? (
        <ul className={styles.rows}>
          {shown.map((b) => (
            <BidLine key={b.id} b={b} currency={r.currency} showPrice={anyPrice} />
          ))}
        </ul>
      ) : null}
      {hiddenCount > 0 ? (
        <button type="button" className={styles.btn} onClick={() => setAll(true)}>
          Show {hiddenCount} more {hiddenCount === 1 ? 'bidder' : 'bidders'} ▾
        </button>
      ) : null}
      {long && all ? (
        <button type="button" className={styles.btn} onClick={() => setAll(false)}>
          Show fewer bidders ▴
        </button>
      ) : null}
    </div>
  );

  return (
    <div>
      {heading ? (
        <div className={styles.boxHead}>
          {[r.type, r.docNumber].filter(Boolean).join(' · ') || 'Procurement request'}
        </div>
      ) : null}
      <div className={styles.box}>
        {n === 0 ? (
          <>
            {details}
            <p className={styles.empty}>No bids published for this request.</p>
            <div className={styles.foot}>{docEl}</div>
          </>
        ) : (
          <>
            {lead ? (
              <div className={styles.top}>
                <div className={styles.topLeft}>
                  <div className={styles.winner}>
                    {lead.name}
                    {winners.length > 1 ? <span className={styles.winnerMore}>+{winners.length - 1} more {winners.length === 2 ? 'winner' : 'winners'}</span> : null}
                  </div>
                  <div className={styles.winnerLine}>
                    <Pill status="Won" />
                  </div>
                </div>
                {leadPrice != null ? (
                  <div
                    className={styles.bigAmt}
                    title={partial ? `Published for ${pricedWinners.length} of ${winners.length} winners` : undefined}
                  >
                    <span className={styles.bigNum}>{formatAmount(leadPrice, r.currency)}</span>
                    <span className={styles.bigNote}>awarded, not spent</span>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className={styles.noWinner}>No winner is recorded for this request.</div>
            )}
            <div className={styles.foot}>
              <button type="button" className={styles.btn} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
                {open ? 'Hide bids ▴' : `Show ${n} ${n === 1 ? 'bid' : 'bids'} ▾`}
              </button>
              {docEl}
            </div>
            {open ? details : null}
          </>
        )}
      </div>
    </div>
  );
}

/** The "Bidding" section of a project: nothing at all when the project has no procurement request.
 *  `labelClass` is the page's own small grey section label (pj-lbl in the side panel, sec-lbl on the page). */
export default function Bidding({ projectId, labelClass, labelStyle }: { projectId: string; labelClass: string; labelStyle?: React.CSSProperties }) {
  const [requests, setRequests] = useState<RequestBox[] | null>(null);

  useEffect(() => {
    let live = true;
    setRequests(null);
    fetch(`/api/bidding?projectId=${encodeURIComponent(projectId)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<BiddingResponse>) : null))
      .then((d) => live && setRequests(d?.requests ?? []))
      .catch(() => live && setRequests([]));
    return () => {
      live = false;
    };
  }, [projectId]);

  if (!requests || requests.length === 0) return null;
  return (
    <div className={styles.section}>
      <div className={labelClass} style={labelStyle}>
        Bidding
      </div>
      <div className={styles.stack}>
        {requests.map((r) => (
          <Box key={r.id} r={r} heading={requests.length > 1} />
        ))}
      </div>
    </div>
  );
}

/** One request for every project at once, for the one-line summary on cards. Quiet on failure: no line. */
export function useBiddingSummaries(): BiddingSummaryMap {
  const [map, setMap] = useState<BiddingSummaryMap>({});
  useEffect(() => {
    let live = true;
    fetch('/api/bidding/summary', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => live && d?.summaries && setMap(d.summaries))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return map;
}
