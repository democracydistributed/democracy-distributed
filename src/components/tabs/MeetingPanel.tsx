'use client';

import { useEffect, useRef, useState } from 'react';
import { daysUntilLabel, fmtLongDate, fmtTimeRange, meetingPhase, monthShort, weekdayShort, type ActivityMeeting, type AgendaEntry } from '@/lib/activity';
import s from './MeetingPanel.module.css';

const CORTEZA_MEETING_RECORD_URL = 'https://app.democracydistributed.com/compose/ns/DD/pages/404424858764640257/record';

const STATUS_TONE: Record<string, string> = { Agreed: 'green', 'Not agreed': 'red', 'Needs more work': 'amber', Parked: 'grey', Noted: 'grey', Withdrawn: 'grey' };

/** Read-only detail for one meeting, in the same right-hand drawer shell the rest of the app uses. */
export default function MeetingPanel({ meeting, orgId, now, onClose }: { meeting: ActivityMeeting | null; orgId: string; now: Date; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const [shareState, setShareState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const shareTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(shareTimer.current), []);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const open = !!meeting;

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
  const discussed = agenda.filter((a) => a.status).length;

  const head = phase === 'ended' ? 'This meeting has ended' : phase === 'live' ? 'Happening now' : m ? `Coming up · ${daysUntilLabel(m.start, now)}` : '';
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
                  {m.location ? <div className={s.place}>{m.location}</div> : null}
                </div>
              </div>

              <div className={`${s.state} ${s[phase]}`}>
                <div className={s.stateHead}>{head}</div>
                {phase !== 'upcoming' && total > 0 ? (
                  <div className={s.bar} aria-hidden="true">
                    <span style={{ width: `${Math.round((discussed / total) * 100)}%` }} />
                  </div>
                ) : null}
                {line ? <div className={s.stateLine}>{line}</div> : null}
              </div>

              <div className={s.sectionHead}>
                Agenda <span>{total}</span>
              </div>
              {total === 0 ? (
                <div className={s.empty}>No agenda yet.</div>
              ) : (
                <ol className={s.agenda}>
                  {agenda.map((a, i) => (
                    <AgendaRow key={a.id} a={a} n={i + 1} orgId={orgId} open={openRow === a.id} onToggle={() => setOpenRow(openRow === a.id ? null : a.id)} />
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

function AgendaRow({ a, n, orgId, open, onToggle }: { a: AgendaEntry; n: number; orgId: string; open: boolean; onToggle: () => void }) {
  const tone = a.status ? (STATUS_TONE[a.status] ?? 'grey') : 'none';
  const expandable = !!a.notes || !!a.suggestionId;
  return (
    <li className={s.row}>
      <button className={s.rowBtn} onClick={onToggle} aria-expanded={expandable ? open : undefined} disabled={!expandable}>
        <span className={s.ref}>{String(n).padStart(2, '0')}</span>
        <span className={s.rowTitle}>{a.title}</span>
        <span className={`${s.status} ${s[tone]}`}>{a.status ? a.status.toUpperCase() : 'UP NEXT'}</span>
      </button>
      {open ? (
        <div className={s.rowBody}>
          {a.notes ? <p>{a.notes}</p> : null}
          {a.suggestionId ? (
            <a href={`/org/${orgId}?tab=suggestions&suggestion=${a.suggestionId}`} className={s.link}>
              Open the suggestion →
            </a>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
