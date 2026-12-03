'use client';

import { useEffect, useRef, useState } from 'react';
import { daysUntilLabel, fmtLongDate, fmtShortDate, fmtTimeRange, meetingPhase, monthShort, weekdayShort, type ActivityMeeting, type AgendaEntry } from '@/lib/activity';
import s from './MeetingPanel.module.css';

const CORTEZA_MEETING_RECORD_URL = 'https://app.democracydistributed.com/compose/ns/DD/pages/404424858764640257/record';

const STATUS_TONE: Record<string, string> = { Agreed: 'green', 'Not agreed': 'red', 'Needs more work': 'amber', Parked: 'grey', Noted: 'grey', Withdrawn: 'grey' };

/** Read-only detail for one meeting, in the same right-hand drawer shell the rest of the app uses. */
export default function MeetingPanel({ meeting, missing = false, orgId, now, onClose }: { meeting: ActivityMeeting | null; missing?: boolean; orgId: string; now: Date; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const [shareState, setShareState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const shareTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(shareTimer.current), []);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const open = !!meeting || missing;

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    setOpenRow(null);
    setShareState('idle');
  }, [meeting?.id]);

  const m = meeting;
  const d = m ? new Date(m.start) : null;
  const phase = m ? meetingPhase(m, now) : 'upcoming';
  const agenda = m?.agenda ?? [];
  const total = agenda.length;
  const agreed = agenda.filter((a) => a.status === 'Agreed').length;

  const head = phase === 'ended' ? (m ? `Ended · ${fmtShortDate(m.start)}` : '') : phase === 'live' ? 'Happening now' : m ? `Coming up · ${daysUntilLabel(m.start, now)}` : '';
  // Only a finished or live meeting has an outcome to report; the agenda itself is described once, below.
  const line = phase !== 'upcoming' && total ? `${agreed} of ${total} item${total === 1 ? '' : 's'} agreed.` : null;

  // Same behaviour as the suggestion panel: native share sheet on touch devices, copy on desktop.
  async function share() {
    if (!m) return;
    const url = `${window.location.origin}/org/${encodeURIComponent(orgId)}?tab=activity&meeting=${encodeURIComponent(m.id)}`;
    const data = { title: m.title, text: m.title, url };
    if (window.matchMedia('(pointer: coarse)').matches && typeof navigator.share === 'function' && (!navigator.canShare || navigator.canShare(data))) {
      try {
        await navigator.share(data);
        return;
      } catch (e) {
        if ((e as DOMException)?.name === 'AbortError') return;
      }
    }
    let next: 'copied' | 'failed' = 'copied';
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      next = 'failed';
    }
    setShareState(next);
    window.clearTimeout(shareTimer.current);
    shareTimer.current = window.setTimeout(() => setShareState('idle'), 2000);
  }

  return (
    <>
      <div className={`overlay${open ? ' open' : ''}`} onClick={onClose} aria-hidden="true" />
      <aside className={`drw${open ? ' open' : ''}`} role="dialog" aria-modal="true" aria-label={m ? `Meeting: ${m.title}` : 'Meeting'} aria-hidden={!open}>
        <button ref={closeRef} className="drw-close" onClick={onClose} aria-label="Close meeting">
          ✕
        </button>
        {missing && !m ? (
          <div className="drw-head">
            <div className="drw-eyebrow">Meeting</div>
            <div className="drw-title">Meeting not found</div>
            <p className={s.empty}>This meeting may have been removed, or the link is wrong.</p>
          </div>
        ) : null}
        {m && d ? (
          <>
            <div className="drw-head">
              <div className="drw-eyebrow">Meeting</div>
              <div className="drw-title">{m.title}</div>
            </div>
            <div className="drw-body" style={{ flex: 1 }}>
              <div className={s.when}>
                <div className={s.tile} aria-hidden="true">
                  <div className={s.tileMonth}>{monthShort(d.getMonth()).toUpperCase()}</div>
                  <div className={s.tileDay}>{d.getDate()}</div>
                  <div className={s.tileWeek}>{weekdayShort(d.getDay()).toUpperCase()}</div>
                </div>
                <div>
                  <div className={s.date}>{fmtLongDate(m.start)}</div>
                  <div className={s.time}>{fmtTimeRange(m.start, m.end)}</div>
                  {m.location ? <Place text={m.location} /> : null}
                </div>
              </div>

              <div className={`${s.state} ${s[phase]}`}>
                <div className={s.stateHead}>
                  {phase === 'live' ? <i className={s.dot} aria-hidden="true" /> : null}
                  {head}
                </div>
                {phase !== 'upcoming' && total > 0 ? (
                  <div className={s.bar} aria-hidden="true">
                    <span style={{ width: `${Math.round((agreed / total) * 100)}%` }} />
                  </div>
                ) : null}
                {line ? <div className={s.stateLine}>{line}</div> : null}
              </div>

              <h3 className={s.sectionHead}>
                Agenda {total > 0 ? <span>{total}</span> : null}
              </h3>
              {total === 0 ? (
                <div className={s.empty}>{phase === 'ended' ? 'No agenda was recorded.' : 'Nothing on the agenda yet.'}</div>
              ) : (
                <ol className={s.agenda}>
                  {agenda.map((a, i) => (
                    <AgendaRow key={a.id} a={a} n={i + 1} orgId={orgId} phase={phase} open={openRow === a.id} onToggle={() => setOpenRow(openRow === a.id ? null : a.id)} />
                  ))}
                </ol>
              )}

            </div>
            <div className="pj-panel-foot sugg-panel-foot">
              <div className="sugg-foot-actions" style={{ marginLeft: 'auto' }}>
                <button type="button" className="sugg-corteza-link sugg-share" aria-label="Share this meeting" onClick={share} aria-live="polite">
                  {shareState === 'idle' ? (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7" />
                      <path d="M16 6l-4-4-4 4" />
                      <path d="M12 2v13" />
                    </svg>
                  ) : null}
                  <span className={shareState === 'idle' ? 'sugg-share-label' : undefined}>{shareState === 'copied' ? 'Link copied ✓' : shareState === 'failed' ? 'Copy failed' : 'Share'}</span>
                </button>
                <a className="sugg-corteza-link" href={`${CORTEZA_MEETING_RECORD_URL}/${encodeURIComponent(m.id)}`} target="_blank" rel="noopener noreferrer">
                  View record ↗
                </a>
              </div>
            </div>
          </>
        ) : null}
      </aside>
    </>
  );
}

/** The place line: a pin, and a real link when the location is a web address. */
function Place({ text }: { text: string }) {
  const isUrl = /^https?:\/\/\S+$/i.test(text.trim());
  return (
    <div className={s.place}>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z" />
        <circle cx="12" cy="10" r="2.5" />
      </svg>
      {isUrl ? (
        <a href={text.trim()} target="_blank" rel="noopener noreferrer" className={s.link}>
          {text.trim()}
        </a>
      ) : (
        <span>{text}</span>
      )}
    </div>
  );
}

function AgendaRow({ a, n, orgId, phase, open, onToggle }: { a: AgendaEntry; n: number; orgId: string; phase: string; open: boolean; onToggle: () => void }) {
  const tone = a.status ? (STATUS_TONE[a.status] ?? 'grey') : 'none';
  const expandable = !!a.notes || !!a.suggestionId;
  const label = a.status ? a.status.toUpperCase() : phase === 'ended' ? 'NOT DISCUSSED' : 'TO DISCUSS';
  const rowInner = (
    <>
      <span className={s.ref}>{String(n).padStart(2, '0')}</span>
      <span className={s.rowTitle}>{a.title}</span>
      <span className={`${s.status} ${s[tone]}`}>{label}</span>
    </>
  );
  return (
    <li className={s.row}>
      {expandable ? (
        <button className={s.rowBtn} onClick={onToggle} aria-expanded={open}>
          {rowInner}
          <span className={`${s.chev}${open ? ` ${s.chevOpen}` : ''}`} aria-hidden="true">›</span>
        </button>
      ) : (
        <div className={s.rowBtn}>{rowInner}</div>
      )}
      {open ? (
        <div className={s.rowBody}>
          {a.notes ? <p>{a.notes}</p> : null}
          {a.suggestionId ? (
            <a href={`/org/${encodeURIComponent(orgId)}?tab=suggestions&suggestion=${encodeURIComponent(a.suggestionId)}`} className={s.link}>
              Open the suggestion →
            </a>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
