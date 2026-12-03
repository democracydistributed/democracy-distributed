// Data shapes and helpers for the Activity tab.
//
// Suggestions come from the live /api/suggestions route. Meetings, decisions and
// finished work have no endpoint yet (the Meeting module is still gaining its
// agenda / vote / action fields), so they are empty until one exists. `demoActivity`
// holds the design mockup's sample content so the layout can be checked with ?demo=1.

import type { Suggestion } from './types';
import { suggestionHeadline } from './text';

/** One agenda entry: a row of Item_Meeting_Connection pointing at a Suggestion. */
export interface AgendaEntry {
  id: string;
  /** The Suggestion this entry is about, when it has one. */
  suggestionId: string | null;
  order: number | null;
  title: string;
  /** Agreed, Not agreed, Needs more work, Parked, Noted or Withdrawn. Null until discussed. */
  status: string | null;
  notes: string | null;
}

export interface ActivityMeeting {
  agenda?: AgendaEntry[];
  id: string;
  title: string;
  /** ISO start time. */
  start: string;
  /** ISO end time, when one was set. */
  end?: string | null;
  location?: string | null;
  agreed: number;
  actions: number;
  actionsDone: number;
  href?: string;
}

export type ActivityKind = 'decision' | 'meeting' | 'work' | 'suggestion';

export interface ActivityEvent {
  id: string;
  kind: ActivityKind;
  /** ISO timestamp. */
  when: string;
  text: string;
}

export interface ActivityData {
  meetings: ActivityMeeting[];
  /** Decisions, finished work and other non-suggestion events. */
  events: ActivityEvent[];
  decisionsMade: number;
}

export const EMPTY_ACTIVITY: ActivityData = { meetings: [], events: [], decisionsMade: 0 };

export const KIND_LABEL: Record<ActivityKind, string> = {
  decision: 'Decision',
  meeting: 'Meeting',
  work: 'Project work',
  suggestion: 'Suggestion',
};

export const FILTERS: { id: 'all' | 'meetings' | 'suggestions' | 'work'; label: string; kinds: ActivityKind[] | null }[] = [
  { id: 'all', label: 'All', kinds: null },
  { id: 'meetings', label: 'Meetings & decisions', kinds: ['meeting', 'decision'] },
  { id: 'suggestions', label: 'Suggestions', kinds: ['suggestion'] },
  { id: 'work', label: 'Work', kinds: ['work'] },
];

/** Suggestions become "New suggestion: …" feed events. */
export function suggestionEvents(list: Suggestion[]): ActivityEvent[] {
  const out: ActivityEvent[] = [];
  list.forEach((s, i) => {
    if (!s.createdAt || Number.isNaN(Date.parse(s.createdAt))) return;
    const head = suggestionHeadline(s).title;
    if (!head) return;
    out.push({ id: `s-${s.suggestionId ?? i}`, kind: 'suggestion', when: s.createdAt, text: `New suggestion: ${head}` });
  });
  return out;
}

/** Newest first. */
export function sortEvents(events: ActivityEvent[]): ActivityEvent[] {
  return events.slice().sort((a, b) => Date.parse(b.when) - Date.parse(a.when));
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const monthName = (m: number) => MONTHS[m];
export const monthShort = (m: number) => MONTHS[m].slice(0, 3);
export const weekdayName = (d: number) => WEEKDAYS[d];
export const weekdayShort = (d: number) => WEEKDAYS[d].slice(0, 3);

export function ordinal(n: number): string {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`;
}

/** "Nov 27" */
export function fmtShortDate(iso: string): string {
  const d = new Date(iso);
  return `${monthShort(d.getMonth())} ${d.getDate()}`;
}

/** "9:50 am" */
export function fmtTime(iso: string): string {
  const d = new Date(iso);
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${h % 12 || 12}:${m} ${h < 12 ? 'am' : 'pm'}`;
}

/** "10:00 – 11:00 am", "11:30 am – 12:30 pm", or just the start time when there is no usable end. */
export function fmtTimeRange(startIso: string, endIso?: string | null): string {
  const start = fmtTime(startIso);
  if (!endIso || Number.isNaN(Date.parse(endIso)) || Date.parse(endIso) <= Date.parse(startIso)) return start;
  if (dayKey(new Date(endIso)) !== dayKey(new Date(startIso))) return start; // multi-day: show the start only
  const end = fmtTime(endIso);
  const [sClock, sHalf] = start.split(' ');
  const [, eHalf] = end.split(' ');
  return sHalf === eHalf ? `${sClock} – ${end}` : `${start} – ${end}`;
}

/** One hour after an "HH:mm" time, stopping at 23:59 rather than rolling into the next day. */
export function plusOneHour(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return '';
  return h >= 23 ? '23:59' : `${pad2(h + 1)}:${pad2(m)}`;
}

/** "18:00" -> "6:00 PM" */
export function fmtSlot(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${pad2(m)} ${h < 12 ? 'AM' : 'PM'}`;
}

/** Every half hour of the day, as "HH:mm". Includes `extra` if it isn't already on the list. */
export function timeSlots(extra?: string): string[] {
  const slots = Array.from({ length: 48 }, (_, i) => `${pad2(Math.floor(i / 2))}:${i % 2 ? '30' : '00'}`);
  if (extra && !slots.includes(extra)) slots.push(extra);
  return slots.sort();
}

export type MeetingPhase = 'upcoming' | 'live' | 'ended';

/** Where a meeting is in time, worked out from the clock (nothing is stored). Without an end time,
 *  a meeting counts as live for two hours after it starts. */
export function meetingPhase(m: { start: string; end?: string | null }, now: Date): MeetingPhase {
  const start = Date.parse(m.start);
  if (start > now.getTime()) return 'upcoming';
  const end = m.end && Date.parse(m.end) > start ? Date.parse(m.end) : start + 2 * 3600_000;
  return now.getTime() < end ? 'live' : 'ended';
}

/** "Today", "Tomorrow" or "In 5 days", by calendar day. */
export function daysUntilLabel(startIso: string, now: Date): string {
  const a = new Date(startIso);
  const days = Math.round((new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86400000);
  return days <= 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`;
}

/** "Friday, November 27, 2026" */
export function fmtLongDate(iso: string): string {
  const d = new Date(iso);
  return `${weekdayName(d.getDay())}, ${monthName(d.getMonth())} ${d.getDate()}, ${d.getFullYear()}`;
}

/** Stable key for matching a calendar cell to a meeting day. */
export const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

const pad2 = (n: number) => String(n).padStart(2, '0');

/** A date and time for the New meeting form, in the `datetime-local` format. Repeats the
 *  newest meeting's weekday and time of day on its next occurrence; with no meetings yet,
 *  tomorrow at 10:00. */
export function suggestNextMeeting(meetings: ActivityMeeting[], now: Date): string {
  const latest = meetings
    .map((m) => new Date(m.start))
    .filter((d) => !Number.isNaN(d.getTime()))
    .sort((a, b) => b.getTime() - a.getTime())[0];
  const next = new Date(now);
  next.setDate(next.getDate() + 1);
  next.setHours(latest ? latest.getHours() : 10, latest ? latest.getMinutes() : 0, 0, 0);
  if (latest) {
    // Walk forward to the same weekday (at most 6 days).
    while (next.getDay() !== latest.getDay()) next.setDate(next.getDate() + 1);
  }
  return `${next.getFullYear()}-${pad2(next.getMonth() + 1)}-${pad2(next.getDate())}T${pad2(next.getHours())}:${pad2(next.getMinutes())}`;
}

/** Sample content from the design mockup, for ?demo=1. Dates are fixed to Nov 2026. */
export function demoActivity(): ActivityData {
  return {
    meetings: [
      { id: 'demo-1', title: 'DD planning: meetings & agendas', start: '2026-11-27T09:50:00', location: 'Online', agreed: 1, actions: 3, actionsDone: 1 },
    ],
    events: [
      { id: 'd1', kind: 'decision', when: '2026-11-27T12:00:00', text: 'A poll on "Build meetings, agendas and votes for DD Central" passed, 1–0.' },
      { id: 'd2', kind: 'meeting', when: '2026-11-27T11:00:00', text: 'Meeting held: DD planning: meetings & agendas. 1 item agreed.' },
      { id: 'd3', kind: 'work', when: '2026-11-27T10:00:00', text: 'Job done: Add meeting, agenda and vote fields in Corteza.' },
    ],
    decisionsMade: 1,
  };
}
