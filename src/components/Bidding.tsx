'use client';

import Link from 'next/link';
import { signIn } from 'next-auth/react';
import { useCallback, useEffect, useId, useState } from 'react';
import {
  BID_OUTCOMES,
  diffAmount,
  displayName,
  formatAmount,
  initialsOf,
  isWon,
  requestFacts,
  requestMeta,
  shortAmount,
  type BidRow,
  type BiddingResponse,
  type BiddingSummary,
  type BiddingSummaryMap,
  type RequestBox,
  type RequestFacts,
} from '@/lib/bidding';
import styles from './Bidding.module.css';

const BUBBLES = 4; // avatar bubbles shown while it is folded

// Statuses that tell you something. "Not selected" and "Bid received" say nothing worth a label.
const NOTE_STATUSES = new Set(['disqualified', 'did not meet requirements']);
const noteFor = (b: BidRow) => (b.status && NOTE_STATUSES.has(b.status.trim().toLowerCase()) ? b.status : null);

function AwardIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="9" r="6" />
      <path d="M8.5 14.5 7 22l5-3 5 3-1.5-7.5" />
    </svg>
  );
}

function Avatar({ name, winner, small }: { name: string; winner?: boolean; small?: boolean }) {
  return (
    <span className={`${styles.avatar} ${winner ? styles.avatarWin : ''} ${small ? styles.avatarSm : ''}`} aria-hidden="true">
      {initialsOf(name)}
    </span>
  );
}

/** A bidder's name, shown in normal case, with the City's own text on hover. Linked when matched to an org. */
function Name({ b, className }: { b: BidRow; className?: string }) {
  const shown = displayName(b.name);
  const title = shown !== b.name ? b.name : undefined;
  return b.orgId ? (
    <Link className={`${styles.nameLink} ${className ?? ''}`} href={`/org/${encodeURIComponent(b.orgId)}`} title={title}>
      {shown}
    </Link>
  ) : (
    <span className={className} title={title}>
      {shown}
    </span>
  );
}

/** On a bid a member added: who added it and the link they gave. Imported bids show nothing here. */
function AddedBy({ b }: { b: BidRow }) {
  if (!b.memberAdded) return null;
  return (
    <span className={styles.addedBy}>
      Added by {b.addedBy ?? 'a member'}
      {b.source ? (
        <>
          {' · '}
          <a className={styles.addedLink} href={b.source} target="_blank" rel="noopener noreferrer nofollow ugc">
            their source ↗
          </a>
        </>
      ) : null}
    </span>
  );
}

/** Who got the contract, and for how much. Used full size on the project page and compact in the side panel. */
function WinnerCard({ r, facts, compact }: { r: RequestBox; facts: RequestFacts; compact?: boolean }) {
  const lead = facts.winners[0];
  const n = r.bids.length;
  const cur = r.currency;
  const total = facts.awardTotal;
  const exact = total == null ? undefined : facts.ceiling ? `${formatAmount(total, cur)} listed for each winner` : formatAmount(total, cur) + (facts.partial ? ` (published for ${facts.winners.filter((w) => w.amount != null).length} of ${facts.winners.length} winners)` : '');
  return (
    <div className={`${styles.winnerCard} ${compact ? styles.winnerCardCompact : ''}`}>
      <Avatar name={lead.name} winner />
      <div className={styles.winnerMain}>
        <div className={styles.winnerLabel}>Contract went to</div>
        <div className={styles.winnerName}>
          <Name b={lead} />
          {facts.winners.length > 1 ? <span className={styles.more}>+{facts.winners.length - 1} more</span> : null}
        </div>
        {facts.lowest ? (
          <span className={styles.lowest}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M20 6 9 17l-5-5" />
            </svg>
            Lowest of {n} bids
          </span>
        ) : null}
      </div>
      {total != null ? (
        <div className={styles.winnerAmt} title={exact}>
          <span className={styles.amtBig}>
            {shortAmount(total, cur)}
            {facts.ceiling ? ' each' : ''}
          </span>
          <span className={styles.amtNote}>{facts.ceiling ? 'likely a ceiling, not a bid' : 'awarded, not spent yet'}</span>
        </div>
      ) : null}
    </div>
  );
}

/** The one row per bidder: name, a bar sized by price, and an amount (or the gap from the winner). */
function BidBars({ r, facts }: { r: RequestBox; facts: RequestFacts }) {
  const cur = r.currency;
  const oneWinnerPrice = facts.winners.length === 1 && facts.winners[0].amount != null ? (facts.winners[0].amount as number) : null;
  return (
    <ul className={styles.rows}>
      {r.bids.map((b) => {
        const won = isWon(b.status);
        const note = noteFor(b);
        const bar = facts.ceiling || b.amount == null || facts.max == null ? null : Math.max(3, Math.round((b.amount / facts.max) * 100));
        const exact = b.amount != null ? formatAmount(b.amount, cur) : undefined;
        return (
          <li key={b.id} className={styles.row}>
            <div className={styles.rName}>
              <Name b={b} className={won ? styles.rNameWin : undefined} />
              {note ? <span className={styles.note}>{note}</span> : null}
              {b.hidden ? <span className={styles.note}>Hidden from the public</span> : null}
              <AddedBy b={b} />
            </div>
            {bar != null ? (
              <div className={styles.track} aria-hidden="true">
                <div className={`${styles.bar} ${won ? styles.barWin : ''}`} style={{ width: `${bar}%` }} />
              </div>
            ) : (
              <div className={styles.trackEmpty} aria-hidden="true" />
            )}
            <div className={styles.rAmt}>
              {b.amount == null ? (
                <span className={styles.none}>Not published</span>
              ) : (
                <span className={`${styles.num} ${won ? styles.numWin : ''}`} title={exact}>
                  {!won && oneWinnerPrice != null && !facts.ceiling ? diffAmount(b.amount, oneWinnerPrice, cur) : shortAmount(b.amount, cur)}
                </span>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** When no price was published there is nothing to measure: just who bid, with the winner marked. */
function BidChips({ r }: { r: RequestBox }) {
  return (
    <>
      <div className={styles.chipWrap}>
        {r.bids.map((b) => {
          const won = isWon(b.status);
          const note = noteFor(b);
          return (
            <span key={b.id} className={`${styles.nameChip} ${won ? styles.nameChipWin : ''}`}>
              {won ? <AwardIcon size={13} /> : null}
              <Name b={b} />
              {note ? <span className={styles.note}>{note}</span> : null}
              {b.hidden ? <span className={styles.note}>Hidden</span> : null}
              <AddedBy b={b} />
            </span>
          );
        })}
      </div>
      <p className={styles.noPrices}>The City didn’t publish prices.</p>
    </>
  );
}

type AddState =
  | { step: 'closed' }
  | { step: 'checking' }
  | { step: 'signin' }
  | { step: 'form'; handle: string | null }
  | { step: 'added'; name: string; handle: string | null };

/** "+ Add bidders" for a request the City published no bidder list for. A signed-in member fills
 *  in one bidder at a time; it's saved as theirs and shows on the page right away. */
function AddBidders({ r, projectId, onAdded, hasBids }: { r: RequestBox; projectId: string; onAdded: () => void; hasBids: boolean }) {
  const [state, setState] = useState<AddState>({ step: 'closed' });
  const [name, setName] = useState('');
  const [outcome, setOutcome] = useState<string>(BID_OUTCOMES[0]);
  const [price, setPrice] = useState('');
  const [source, setSource] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const uid = useId();
  const doc = r.docNumber ? `doc ${r.docNumber}` : 'this request';

  const open = async (keepSource: boolean) => {
    setError(null);
    setName('');
    setOutcome(BID_OUTCOMES[0]);
    setPrice('');
    if (!keepSource) setSource('');
    setState({ step: 'checking' });
    const me = await fetch('/api/me?brief=1', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null);
    setState(me?.ok ? { step: 'form', handle: me.handle ?? null } : { step: 'signin' });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || state.step !== 'form') return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/bidding/bids', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ projectId, requestId: r.id, name, outcome, price, source }),
      });
      const data = await res.json().catch(() => null);
      if (res.status === 401) {
        setState({ step: 'signin' });
        return;
      }
      if (!res.ok || !data?.ok) {
        setError(data?.error ?? 'Something went wrong, please try again.');
        return;
      }
      setState({ step: 'added', name: name.trim(), handle: state.handle });
      onAdded();
    } catch {
      setError('Something went wrong, please try again.');
    } finally {
      setBusy(false);
    }
  };

  if (state.step === 'closed' || state.step === 'checking') {
    return hasBids ? (
      <button type="button" className={styles.btn} onClick={() => open(true)} disabled={state.step === 'checking'}>
        + Add another bidder
      </button>
    ) : (
      <div className={styles.addPrompt}>
        <span>No bidder list published for {doc}.</span>
        <button type="button" className={styles.btn} onClick={() => open(false)} disabled={state.step === 'checking'}>
          + Add bidders
        </button>
      </div>
    );
  }

  if (state.step === 'signin') {
    return (
      <div className={styles.addPrompt} role="status">
        <span>Sign in to add bidders to {doc}.</span>
        <span className={styles.addActions}>
          <button type="button" className={styles.btn} onClick={() => signIn('corteza', { callbackUrl: window.location.href })}>
            Sign in
          </button>
          <button type="button" className={styles.btnQuiet} onClick={() => setState({ step: 'closed' })}>
            Cancel
          </button>
        </span>
      </div>
    );
  }

  if (state.step === 'added') {
    return (
      <div className={styles.addPrompt} role="status">
        <span>
          Added {displayName(state.name)}. It’s live on this project now, marked as added by {state.handle ?? 'you'}.
        </span>
        <button type="button" className={styles.btn} onClick={() => open(true)}>
          + Add another
        </button>
      </div>
    );
  }

  return (
    <form className={styles.addForm} onSubmit={submit} noValidate>
      <div className={styles.addHead}>
        <span>Add a bidder to {doc}</span>
        <button type="button" className={styles.close} aria-label="Close" onClick={() => setState({ step: 'closed' })}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      <label className={styles.field} htmlFor={`${uid}-name`}>
        <span className={styles.fieldLabel}>Bidder, as the City writes it</span>
        <input id={`${uid}-name`} className={styles.input} value={name} onChange={(e) => setName(e.target.value)} placeholder="Company name" maxLength={200} autoComplete="off" required autoFocus />
      </label>
      <div className={styles.fieldRow}>
        <label className={styles.field} htmlFor={`${uid}-outcome`}>
          <span className={styles.fieldLabel}>Outcome</span>
          <select id={`${uid}-outcome`} className={styles.input} value={outcome} onChange={(e) => setOutcome(e.target.value)}>
            {BID_OUTCOMES.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field} htmlFor={`${uid}-price`}>
          <span className={styles.fieldLabel}>Price, {(r.currency ?? 'CAD').toUpperCase()}</span>
          <input id={`${uid}-price`} className={`${styles.input} ${styles.num}`} value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="Not published" autoComplete="off" />
        </label>
      </div>
      <label className={styles.field} htmlFor={`${uid}-source`}>
        <span className={styles.fieldLabel}>Source</span>
        <input id={`${uid}-source`} className={styles.input} type="url" value={source} onChange={(e) => setSource(e.target.value)} placeholder="Link to the City document" autoComplete="off" required />
      </label>
      <p className={styles.addHint}>
        Posting as {state.handle ?? 'you'}. It shows right away, marked as added by you, with your source link.
      </p>
      {error ? (
        <p className={styles.addError} role="alert">
          {error}
        </p>
      ) : null}
      <div className={styles.addSend}>
        <button type="submit" className={styles.primary} disabled={busy || !name.trim() || !source.trim()}>
          {busy ? 'Publishing…' : 'Publish bidder →'}
        </button>
      </div>
    </form>
  );
}

function Box({ r, heading, projectId, onAdded }: { r: RequestBox; heading: boolean; projectId: string; onAdded: () => void }) {
  const facts = requestFacts(r.bids);
  const n = r.bids.length;
  const [showAll, setShowAll] = useState(false);
  const [details, setDetails] = useState(false);
  const others = r.bids.filter((b) => !isWon(b.status));
  // The list starts folded whenever anyone besides the winner(s) bid; "See all bidders" opens it.
  const folded = others.length > 0;
  const open = !folded || showAll;
  const stackFrom = others.slice(0, BUBBLES);
  const rest = Math.max(0, others.length - stackFrom.length);
  // Members can add bidders while the request is open, whether or not it already has bids.
  const canAdd = (r.status ?? '').trim().toLowerCase() === 'open';

  const source = r.sourceLink ? (
    <a className={styles.link} href={r.sourceLink} target="_blank" rel="noopener noreferrer" title={r.docNumber ? `City document ${r.docNumber}` : undefined}>
      City source ↗
    </a>
  ) : r.docNumber ? (
    <span className={styles.docPlain}>
      City doc{' '}
      <span className={styles.num}>{r.docNumber}</span>
    </span>
  ) : (
    <span />
  );

  return (
    <div>
      {heading ? <div className={styles.boxHead}>{r.docNumber ? <>Doc <span className={styles.num}>{r.docNumber}</span></> : 'Procurement request'}</div> : null}
      <div className={styles.box}>
        <div className={styles.meta}>{requestMeta(r)}</div>

        {n === 0 ? (canAdd ? null : <p className={styles.empty}>No bids published for this request.</p>) : (
          <>
            {facts.winners.length > 0 ? <WinnerCard r={r} facts={facts} /> : <p className={styles.empty}>No winner is recorded for this request.</p>}

            {folded && !showAll ? (
              <div className={styles.stackRow}>
                <div className={styles.stack} aria-hidden="true">
                  {stackFrom.map((b) => (
                    <Avatar key={b.id} name={b.name} small />
                  ))}
                  {rest > 0 ? <span className={`${styles.avatar} ${styles.avatarSm} ${styles.avatarMore}`}>+{rest}</span> : null}
                </div>
                <span className={styles.stackText}>{others.length} other {others.length === 1 ? 'bidder' : 'bidders'}</span>
              </div>
            ) : null}

            {open ? (facts.anyPrice ? <BidBars r={r} facts={facts} /> : <BidChips r={r} />) : null}

            {folded ? (
              <button type="button" className={styles.btn} aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
                {showAll ? 'Hide bidders ▴' : 'See all bidders ▾'}
              </button>
            ) : null}
          </>
        )}
        {/* One place in the tree whether or not bids exist yet, so its "Added" message survives the reload. */}
        {canAdd ? <AddBidders r={r} projectId={projectId} onAdded={onAdded} hasBids={n > 0} /> : null}

        <div className={styles.foot}>
          {source}
          {r.title ? (
            <button type="button" className={styles.btn} aria-expanded={details} onClick={() => setDetails((v) => !v)}>
              {details ? 'Hide request details ▴' : 'Request details ▾'}
            </button>
          ) : null}
        </div>
        {details && r.title ? <p className={styles.title}>{r.title}</p> : null}
      </div>
    </div>
  );
}

/** The side panel's version: who won and for how much, with a way through to the full section. */
function CompactBox({ r, projectId }: { r: RequestBox; projectId: string }) {
  const facts = requestFacts(r.bids);
  const n = r.bids.length;
  return (
    <div className={styles.box}>
      {n === 0 ? (
        <p className={styles.emptyCompact}>No bids published for this request.</p>
      ) : facts.winners.length > 0 ? (
        <WinnerCard r={r} facts={facts} compact />
      ) : (
        <p className={styles.emptyCompact}>
          {n} {n === 1 ? 'bid' : 'bids'}, no winner recorded.
        </p>
      )}
      {n > 0 ? (
        <div className={styles.foot}>
          <a className={styles.link} href={`/project/${encodeURIComponent(projectId)}#bidding`} target="_blank" rel="noopener noreferrer">
            See all {n} {n === 1 ? 'bid' : 'bids'} ↗
          </a>
        </div>
      ) : null}
    </div>
  );
}

/** The "Bidding" section of a project: nothing at all when the project has no procurement request.
 *  `labelClass` is the page's own small grey section label (pj-lbl in the side panel, sec-lbl on the page). */
export default function Bidding({
  projectId,
  labelClass,
  labelStyle,
  compact,
}: {
  projectId: string;
  labelClass: string;
  labelStyle?: React.CSSProperties;
  /** The side panel shows a short winner card and links to the project page for the rest. */
  compact?: boolean;
}) {
  const [requests, setRequests] = useState<RequestBox[] | null>(null);
  // Bumped after a member adds a bidder, to read the section again with their bid in it.
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let live = true;
    // A reload keeps the current boxes on screen (and any open form's message) until the new answer comes.
    if (version === 0) setRequests(null);
    fetch(`/api/bidding?projectId=${encodeURIComponent(projectId)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<BiddingResponse>) : null))
      .then((d) => live && (d || version === 0) && setRequests(d?.requests ?? []))
      .catch(() => live && version === 0 && setRequests([]));
    return () => {
      live = false;
    };
  }, [projectId, version]);

  if (!requests || requests.length === 0) return null;
  return (
    <div className={styles.section} id="bidding">
      <div className={labelClass} style={labelStyle}>
        Bidding
      </div>
      <div className={styles.stackBoxes}>
        {requests.map((r) => (compact ? <CompactBox key={r.id} r={r} projectId={projectId} /> : <Box key={r.id} r={r} heading={requests.length > 1} projectId={projectId} onAdded={reload} />))}
      </div>
    </div>
  );
}

/** The two quiet chips on a project card: who won, and how many bids. No money on cards. */
export function CardChips({ summary }: { summary: BiddingSummary }) {
  return (
    <div className={styles.cardChips}>
      {summary.winner ? (
        <span className={`${styles.cardChip} ${styles.cardChipWin}`} title={summary.winner}>
          <AwardIcon size={13} />
          <span className={styles.cardChipText}>
            {displayName(summary.winner)}
            {summary.moreWinners > 0 ? ` +${summary.moreWinners}` : ''}
          </span>
        </span>
      ) : null}
      <span className={styles.cardChip}>
        {summary.bidCount} {summary.bidCount === 1 ? 'bid' : 'bids'}
      </span>
    </div>
  );
}

/** One request for every project at once, for the card chips. Quiet on failure: no chips. */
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
