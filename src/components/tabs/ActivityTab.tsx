'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchActivity, fetchSuggestions, postMeeting } from '@/lib/api';
import {
  EMPTY_ACTIVITY,
  FILTERS,
  KIND_LABEL,
  dayKey,
  demoActivity,
  fmtShortDate,
  fmtSlot,
  fmtTimeRange,
  monthName,
  timeSlots,
  monthShort,
  ordinal,
  plusOneHour,
  sortEvents,
  suggestNextMeeting,
  suggestionEvents,
  weekdayName,
  weekdayShort,
  type ActivityData,
  type ActivityKind,
  type ActivityMeeting,
} from '@/lib/activity';
import type { Suggestion } from '@/lib/types';
import MeetingPanel from './MeetingPanel';
import s from './ActivityTab.module.css';

const ICON: Record<ActivityKind, string> = { decision: '✓', meeting: '◷', work: '■', suggestion: '✎' };
const WEEK = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

export default function ActivityTab({ orgId }: { orgId: string }) {
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['id']>('all');
  const [now, setNow] = useState(() => new Date());
  // Re-check the clock every minute so a meeting moves from Coming up to Happening now while the tab stays open.
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  const [cursor, setCursor] = useState(() => new Date(now.getFullYear(), now.getMonth(), 1));
  const [data, setData] = useState<ActivityData>(EMPTY_ACTIVITY);
  const [meetingsError, setMeetingsError] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [reloads, setReloads] = useState(0);
  // A day picked on the calendar filters the meeting lists to that day.
  const [dayDate, setDayDate] = useState<Date | null>(null);
  const dayFilter = dayDate ? dayKey(dayDate) : null;
  // How many of each list are showing. "Show more" raises them.
  const [pastShown, setPastShown] = useState(2);
  const [upcomingShown, setUpcomingShown] = useState(2);
  const FEED_START = 5;
  const [feedShown, setFeedShown] = useState(FEED_START);
  // Meetings saved in this visit. Shown straight away, in case the refreshed list doesn't include them yet.
  const [justAdded, setJustAdded] = useState<ActivityMeeting[]>([]);
  const allMeetings = useMemo(() => [...data.meetings, ...justAdded.filter((j) => !data.meetings.some((m) => m.id === j.id))], [data.meetings, justAdded]);
  // Which meeting's panel is open. Kept in the URL (?meeting=) so a meeting can be linked to.
  // Read after mount (not during render) so the server and browser render the same first paint.
  const [openId, setOpenId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const pushedRef = useRef(false);
  useEffect(() => {
    const read = () => setOpenId(new URLSearchParams(window.location.search).get('meeting'));
    read();
    window.addEventListener('popstate', read); // the phone's back button closes the panel
    return () => window.removeEventListener('popstate', read);
  }, []);
  const setMeetingParam = (id: string | null) => {
    if (id) {
      const url = new URL(window.location.href);
      url.searchParams.set('meeting', id);
      window.history.pushState(null, '', url);
      pushedRef.current = true;
      setOpenId(id);
    } else if (pushedRef.current) {
      pushedRef.current = false;
      window.history.back(); // popstate then clears openId
    } else {
      const url = new URL(window.location.href);
      url.searchParams.delete('meeting');
      window.history.replaceState(null, '', url);
      setOpenId(null);
    }
  };
  const openMeeting = allMeetings.find((m) => m.id === openId) ?? null;
  const meetingMissing = !!openId && !openMeeting && loaded;
  const loadActivity = () => setReloads((n) => n + 1);

  // Meetings, agendas and decisions. ?demo=1 swaps in the mockup's sample content instead.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('demo') === '1') {
      setData(demoActivity());
      setLoaded(true);
      return;
    }
    let alive = true;
    fetchActivity(orgId)
      .then((d) => {
        if (!alive) return;
        setData(d);
        setMeetingsError(null);
        setLoaded(true);
      })
      .catch((e: Error) => {
        if (!alive) return;
        setMeetingsError(e.message);
        setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [orgId, reloads]);

  useEffect(() => {
    let alive = true;
    fetchSuggestions(orgId)
      .then((d) => alive && setSuggestions(d.suggestions))
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [orgId]);

  const feed = useMemo(() => {
    const all = sortEvents([...data.events, ...suggestionEvents(suggestions ?? [])]);
    const kinds = FILTERS.find((f) => f.id === filter)?.kinds;
    return kinds ? all.filter((e) => kinds.includes(e.kind)) : all;
  }, [data.events, suggestions, filter]);

  const { upcoming, past } = useMemo(() => {
    const t = now.getTime();
    const sorted = allMeetings.filter((m) => !dayFilter || dayKey(new Date(m.start)) === dayFilter).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    return {
      upcoming: sorted.filter((m) => Date.parse(m.start) >= t),
      past: sorted.filter((m) => Date.parse(m.start) < t).reverse(),
    };
  }, [allMeetings, now, dayFilter]);

  const pastByDay = useMemo(() => {
    const groups: { key: string; date: Date; meetings: ActivityMeeting[] }[] = [];
    for (const m of past.slice(0, pastShown)) {
      const d = new Date(m.start);
      const key = dayKey(d);
      const g = groups.find((x) => x.key === key);
      if (g) g.meetings.push(m);
      else groups.push({ key, date: d, meetings: [m] });
    }
    return groups;
  }, [past, pastShown]);

  // Every meeting that has happened, whatever day filter is on.
  const meetingsHeld = allMeetings.filter((m) => Date.parse(m.start) < now.getTime()).length;
  const meetingDays = useMemo(() => new Set(allMeetings.map((m) => dayKey(new Date(m.start)))), [allMeetings]);

  return (
    <div className={s.layout}>
      <div className={s.main}>
        <section className={s.card}>
          <div className={s.headRow}>
            <h2 className={s.h2}>
              Upcoming meetings <span className={s.count}>{upcoming.length}</span>
            </h2>
            {!formOpen ? (
              <button type="button" className={s.newBtn} onClick={() => setFormOpen(true)}>
                + New meeting
              </button>
            ) : null}
          </div>
          {formOpen ? (
            <NewMeetingForm
              orgId={orgId}
              defaultWhen={suggestNextMeeting(allMeetings, now)}
              onClose={() => setFormOpen(false)}
              onCreated={(m) => {
                setJustAdded((j) => [...j, m]);
                setFormOpen(false);
                loadActivity();
              }}
            />
          ) : null}
          {upcoming.length === 0 ? (
            <div className={s.empty}>
              <div className={s.emptyIcon}>
                <CalendarIcon />
              </div>
              <div className={s.emptyText}>
                <div className={s.emptyTitle}>{dayFilter ? 'No upcoming meeting on this day' : 'No meeting scheduled'}</div>
              </div>
            </div>
          ) : (
            <>
              {upcoming.slice(0, upcomingShown).map((m, i, shown) => (
                <MeetingCard key={m.id} m={m} onOpen={() => setMeetingParam(m.id)} faded={upcoming.length > upcomingShown && i === shown.length - 1} />
              ))}
              <ShowMore shown={upcomingShown} initial={2} total={upcoming.length} onMore={() => setUpcomingShown((n) => n + 10)} onLess={() => setUpcomingShown(2)} />
            </>
          )}

          <div className={s.rule} />

          <h2 className={s.h2}>
            Past meetings <span className={s.count}>{past.length}</span>
          </h2>
          {meetingsError ? <div className={s.sub}>Could not load meetings: {meetingsError}</div> : null}
          {pastByDay.length === 0 && !meetingsError ? <div className={s.sub}>{dayFilter ? 'No past meeting on this day.' : 'No meetings have been held yet.'}</div> : null}
          {pastByDay.map((g, gi) => (
            <div key={g.key} className={s.dayGroup}>
              <div className={s.dayLabel}>
                <b>
                  {monthName(g.date.getMonth())} {ordinal(g.date.getDate())}
                </b>{' '}
                <span className={s.sub}>{weekdayName(g.date.getDay())}</span>
              </div>
              {g.meetings.map((m, mi) => (
                <MeetingCard key={m.id} m={m} onOpen={() => setMeetingParam(m.id)} faded={past.length > pastShown && gi === pastByDay.length - 1 && mi === g.meetings.length - 1} />
              ))}
            </div>
          ))}
          <ShowMore shown={pastShown} initial={2} total={past.length} onMore={() => setPastShown((n) => n + 10)} onLess={() => setPastShown(2)} />
        </section>

        <section className={s.card}>
          <div className={s.feedHead}>
            <h2 className={s.h2}>What&apos;s been happening</h2>
            <div className={s.filters} role="group" aria-label="Filter activity">
              {FILTERS.map((f) => (
                <button key={f.id} type="button" aria-pressed={filter === f.id} className={filter === f.id ? s.filterOn : s.filter} onClick={() => setFilter(f.id)}>
                  {f.label}
                </button>
              ))}
            </div>
          </div>
          {error && !feed.length ? (
            <div className={s.sub}>Could not load suggestions: {error}</div>
          ) : !suggestions && !feed.length ? (
            <div className={s.sub}>Loading activity…</div>
          ) : feed.length === 0 ? (
            <div className={s.sub}>Nothing here yet.</div>
          ) : (
            feed.slice(0, feedShown).map((e) => (
              <div key={e.id} className={s.event}>
                <span className={`${s.dot} ${s[`dot_${e.kind}`]}`} aria-hidden="true">
                  {ICON[e.kind]}
                </span>
                <div className={s.eventBody}>
                  <div className={s.eventText}>{e.text}</div>
                  <div className={s.eventMeta}>
                    {fmtShortDate(e.when)} · {KIND_LABEL[e.kind]}
                  </div>
                </div>
              </div>
            ))
          )}
          <ShowMore shown={feedShown} initial={FEED_START} total={feed.length} onMore={() => setFeedShown((n) => n + FEED_START)} onLess={() => setFeedShown(FEED_START)} />
        </section>
      </div>

      <aside className={s.side}>
        <section className={`${s.card} ${s.calCard}`}>
          <Calendar
            cursor={cursor}
            setCursor={setCursor}
            today={now}
            meetingDays={meetingDays}
            selected={dayDate ?? undefined}
            pickableDays={meetingDays}
            onPick={(d) => setDayDate((cur) => (cur && dayKey(cur) === dayKey(d) ? null : d))}
          />
          {dayDate ? (
            <div className={s.dayFilterBar}>
              <span>
                {monthName(dayDate.getMonth())} {dayDate.getDate()}
              </span>
              <button type="button" className={s.clearBtn} aria-label="Show all meetings" onClick={() => setDayDate(null)}>
                ✕
              </button>
            </div>
          ) : null}
        </section>

        <section className={s.sofar}>
          <div className={s.eyebrow}>SO FAR</div>
          <Stat n={meetingsHeld} label={meetingsHeld === 1 ? 'meeting held' : 'meetings held'} />
          <Stat n={suggestions ? suggestions.length : '–'} label={suggestions?.length === 1 ? 'suggestion' : 'suggestions'} />
        </section>

      </aside>
      <MeetingPanel meeting={openMeeting} missing={meetingMissing} orgId={orgId} now={now} onClose={() => setMeetingParam(null)} />
    </div>
  );
}

function NewMeetingForm({ orgId, defaultWhen, onClose, onCreated }: { orgId: string; defaultWhen: string; onClose: () => void; onCreated: (m: ActivityMeeting) => void }) {
  const [subject, setSubject] = useState('');
  const [date, setDate] = useState(defaultWhen.slice(0, 10)); // "YYYY-MM-DD"
  const [startTime, setStartTime] = useState(defaultWhen.slice(11)); // "HH:mm"
  // Ends one hour after the start until the person picks their own end time.
  const [endTime, setEndTime] = useState(() => plusOneHour(defaultWhen.slice(11)));
  const [endTouched, setEndTouched] = useState(false);
  const [open, setOpen] = useState<null | 'date' | 'start' | 'end'>(null);
  const whenRef = useRef<HTMLDivElement>(null);
  // Close the open popup on a click elsewhere or Escape.
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      if (whenRef.current && !whenRef.current.contains(e.target as Node)) setOpen(null);
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null);
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  const [cursor, setCursor] = useState(() => new Date(`${defaultWhen.slice(0, 10)}T00:00`));
  const picked = new Date(`${date}T00:00`);
  const now = useMemo(() => new Date(), []);
  const [location, setLocation] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      // Picked in local time; sent as exact moments. The end is on the same day as the start.
      const start = new Date(`${date}T${startTime}`);
      const end = endTime ? new Date(`${date}T${endTime}`) : null;
      if (end && end <= start) throw new Error('The end time needs to be after the start time.');
      const { id } = await postMeeting({ orgId, subject, start: start.toISOString(), end: end?.toISOString(), location: location || undefined });
      onCreated({ id, title: subject, start: start.toISOString(), end: end?.toISOString() ?? null, location: location || null, agreed: 0, actions: 0, actionsDone: 0, agenda: [] });
    } catch (e2) {
      setErr((e2 as Error).message);
      setBusy(false);
    }
  }

  return (
    <form className={s.form} onSubmit={submit}>
      <label className={s.field}>
        <span>Meeting name</span>
        <input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} required autoFocus />
      </label>
      <div className={s.field} ref={whenRef}>
        <span>When</span>
        <div className={s.whenRow}>
          <div className={s.pop}>
            <button type="button" className={s.chip} aria-expanded={open === 'date'} onClick={() => setOpen(open === 'date' ? null : 'date')}>
              {weekdayShort(picked.getDay())}, {monthShort(picked.getMonth())} {picked.getDate()}
            </button>
            {open === 'date' ? (
              <div className={`${s.popBox} ${s.popCal}`}>
                <Calendar
                  cursor={cursor}
                  setCursor={setCursor}
                  today={now}
                  meetingDays={new Set()}
                  selected={picked}
              hideLegend
                  onPick={(d) => {
                    setDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
                    setOpen(null);
                  }}
                />
              </div>
            ) : null}
          </div>
          <div className={s.pop}>
            <button type="button" className={s.chip} aria-expanded={open === 'start'} onClick={() => setOpen(open === 'start' ? null : 'start')}>
              {fmtSlot(startTime)}
            </button>
            {open === 'start' ? (
              <TimeList
                slots={timeSlots(startTime)}
                value={startTime}
                onPick={(v) => {
                  setStartTime(v);
                  if (!endTouched) setEndTime(plusOneHour(v));
                  setOpen(null);
                }}
              />
            ) : null}
          </div>
          <span className={s.to}>to</span>
          <div className={s.pop}>
            <button type="button" className={s.chip} aria-expanded={open === 'end'} onClick={() => setOpen(open === 'end' ? null : 'end')}>
              {endTime ? fmtSlot(endTime) : 'No end'}
            </button>
            {open === 'end' ? (
              <TimeList
                slots={timeSlots(endTime).filter((x) => x > startTime || x === endTime)}
                value={endTime}
                onPick={(v) => {
                  setEndTime(v);
                  setEndTouched(true);
                  setOpen(null);
                }}
              />
            ) : null}
          </div>
        </div>
      </div>
      <div className={s.formRow}>
        <label className={s.field}>
          <span>Where (optional)</span>
          <input value={location} onChange={(e) => setLocation(e.target.value)} maxLength={200} placeholder="Online, a room, a link…" />
        </label>
      </div>
      {err ? <div className={s.formErr} role="alert">{err}</div> : null}
      <div className={s.formBtns}>
        <button type="submit" className={s.newBtn} disabled={busy}>
          {busy ? 'Saving…' : 'Schedule meeting'}
        </button>
        <button type="button" className={s.cancelBtn} onClick={onClose}>
          Cancel
        </button>
      </div>
      <div className={s.sub}>After you schedule it, the meeting appears here, ready for an agenda.</div>
    </form>
  );
}

/** Scrollable list of times, opened on the selected one. */
function TimeList({ slots, value, onPick }: { slots: string[]; value: string; onPick: (v: string) => void }) {
  return (
    <div className={`${s.popBox} ${s.popTimes}`} role="listbox">
      {slots.map((t) => (
        <button
          key={t}
          type="button"
          role="option"
          aria-selected={t === value}
          className={t === value ? s.timeOn : s.time}
          ref={(el) => {
            if (el && t === value) el.scrollIntoView({ block: 'center' });
          }}
          onClick={() => onPick(t)}
        >
          {fmtSlot(t)}
        </button>
      ))}
    </div>
  );
}

function Stat({ n, label }: { n: number | string; label: string }) {
  return (
    <div className={s.stat}>
      <div className={s.statN}>{n}</div>
      <div className={s.statL}>{label}</div>
    </div>
  );
}

/** "Show more" while some are hidden, "Show less" once more than the starting number is showing. */
function ShowMore({ shown, initial, total, onMore, onLess }: { shown: number; initial: number; total: number; onMore: () => void; onLess: () => void }) {
  const hasMore = total > shown;
  const canCollapse = shown > initial && total > initial;
  if (!hasMore && !canCollapse) return null;
  return (
    <div className={s.showRow}>
      {hasMore ? (
        <button type="button" className={s.showMore} onClick={onMore}>
          Show more
        </button>
      ) : null}
      {canCollapse ? (
        <button type="button" className={s.showMore} onClick={onLess}>
          Show less
        </button>
      ) : null}
    </div>
  );
}

function MeetingCard({ m, onOpen, faded = false }: { m: ActivityMeeting; onOpen: () => void; faded?: boolean }) {
  const cardClass = `${s.meetCard}${faded ? ` ${s.faded}` : ''}`;
  const d = new Date(m.start);
  const body = (
    <>
      <div className={s.dateTile} aria-hidden="true">
        <div className={s.dateMonth}>{monthShort(d.getMonth()).toUpperCase()}</div>
        <div className={s.dateBody}>
          <div className={s.dateDay}>{d.getDate()}</div>
          <div className={s.dateWeek}>{weekdayShort(d.getDay()).toUpperCase()}</div>
        </div>
      </div>
      <div className={s.meetInfo}>
        {m.location ? <div className={s.sub}>{m.location}</div> : null}
        <div className={s.meetTitle}>{m.title}</div>
        <div className={s.meetTime}>{fmtTimeRange(m.start, m.end)}</div>
        <div className={s.pills}>
          {m.agreed > 0 ? (
            <span className={s.pillGreen}>
              {m.agreed} item{m.agreed === 1 ? '' : 's'} agreed
            </span>
          ) : null}
          {m.actions > 0 ? (
            <span className={s.pill}>
              {m.actions} action{m.actions === 1 ? '' : 's'} · {m.actionsDone} done
            </span>
          ) : null}
        </div>
      </div>
    </>
  );
  return (
    <div
      className={cardClass}
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      {body}
      <span className={s.meetChev} aria-hidden="true">
        ›
      </span>
    </div>
  );
}

/** Month grid. With `onPick` the days are buttons (used by the New meeting form); without it the grid is display-only. */
function Calendar({
  cursor,
  setCursor,
  today,
  meetingDays,
  selected,
  onPick,
  pickableDays,
  hideLegend,
}: {
  cursor: Date;
  setCursor: (d: Date) => void;
  today: Date;
  meetingDays: Set<string>;
  selected?: Date;
  onPick?: (d: Date) => void;
  /** With onPick: only these days (as dayKey) can be clicked. Default: every day. */
  pickableDays?: Set<string>;
  hideLegend?: boolean;
}) {
  const y = cursor.getFullYear();
  const m = cursor.getMonth();
  const lead = new Date(y, m, 1).getDay();
  const len = new Date(y, m + 1, 0).getDate();
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: len }, (_, i) => i + 1)];
  const step = (delta: number) => setCursor(new Date(y, m + delta, 1));

  return (
    <>
      <div className={s.calHead}>
        <button type="button" className={s.calNav} aria-label="Previous month" onClick={() => step(-1)}>
          ‹
        </button>
        <div className={s.calTitle}>
          {monthName(m)} {y}
        </div>
        <button type="button" className={s.calNav} aria-label="Next month" onClick={() => step(1)}>
          ›
        </button>
      </div>
      <div className={s.calGrid + ' ' + s.calWeek}>
        {WEEK.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>
      <div className={s.calGrid}>
        {cells.map((n, i) => {
          if (n === null) return <div key={`b${i}`} />;
          const key = dayKey(new Date(y, m, n));
          const isMeet = meetingDays.has(key);
          const isToday = key === dayKey(today);
          const isSel = !!selected && key === dayKey(selected);
          const cls = `${s.day} ${isSel ? s.daySel : isToday ? s.dayToday : isMeet ? s.dayMeet : ''}`;
          if (onPick && (!pickableDays || pickableDays.has(key))) {
            return (
              <button key={n} type="button" className={`${cls} ${s.dayBtn}`} aria-pressed={isSel} onClick={() => onPick(new Date(y, m, n))}>
                <span>{n}</span>
                <span className={isMeet ? s.dayDot : s.dayDotOff} />
              </button>
            );
          }
          return (
            <div key={n} className={cls} aria-label={isMeet ? `${monthName(m)} ${n}, meeting` : undefined}>
              <span>{n}</span>
              <span className={isMeet ? s.dayDot : s.dayDotOff} />
            </div>
          );
        })}
      </div>
      {hideLegend ? null : <div className={s.legend}>
        <span className={s.legendItem}>
          <span className={s.legendDot} />
          Meeting
        </span>
        <span className={s.legendItem}>
          <span className={s.legendToday} />
          Today
        </span>
      </div>}
    </>
  );
}

function CalendarIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M16 3v4M8 3v4M3 10h18" />
    </svg>
  );
}
