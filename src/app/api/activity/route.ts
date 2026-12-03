import { NextRequest, NextResponse } from 'next/server';
import { findRecords, getWriteIdentity, readRecord, ReauthRequired } from '@/lib/corteza-write';
import { SUGGESTION_MODULE_ID } from '@/lib/votes-server';
import { suggestionHeadline } from '@/lib/text';
import type { ActivityData, ActivityEvent, ActivityMeeting, AgendaEntry } from '@/lib/activity';

// Meetings, agendas and decisions for one org's Activity tab. Read-only, built from:
//   Meeting                  the meetings themselves
//   Item_Meeting_Connection  one row per agenda entry: Meeting + Suggestion + Order + Notes + Status
// Nothing is written and no events are stored: the feed is worked out on each request.

export const dynamic = 'force-dynamic';

const MEETING_MODULE_ID = '404424858680688641';
const AGENDA_MODULE_ID = '485110517224964097';

const MAX_MEETINGS = 100;
const MAX_ENTRIES = 500;
const MAX_TITLES = 30;
const DECIDED = new Set(['Agreed', 'Not agreed']);

const fail = (error: string, status: number, extra?: Record<string, unknown>) =>
  NextResponse.json({ error, ...extra }, { status, headers: { 'cache-control': 'no-store' } });

const isId = (v: string | undefined): v is string => !!v && /^\d{1,20}$/.test(v);

export async function GET(req: NextRequest) {
  const orgId = (req.nextUrl.searchParams.get('orgId') ?? '').trim();
  if (!/^\d{1,20}$/.test(orgId)) return fail('Unknown organization', 400);

  try {
    const identity = await getWriteIdentity(req);
    const meetingRecs = await findRecords(identity, MEETING_MODULE_ID, `Organization='${orgId}'`, { limit: MAX_MEETINGS, sort: 'StartDateTime DESC' });

    // Agenda entries have no Organization of their own, so ask only for the ones on this org's
    // meetings (IDs are digits straight from Corteza, so they're safe to put in the query).
    const entryRecs = meetingRecs.length
      ? await findRecords(identity, AGENDA_MODULE_ID, meetingRecs.map((m) => `Meeting='${m.recordID}'`).join(' OR '), { limit: MAX_ENTRIES, sort: 'createdAt DESC' })
      : [];

    // Titles for the suggestions behind the agenda entries: one small read each, in parallel,
    // instead of loading the org's whole suggestion list. Decided entries go first, so if there
    // are ever more than MAX_TITLES, the cut only affects undecided ones (they fall back below).
    const wanted = [...entryRecs]
      .sort((a, b) => Number(DECIDED.has(b.values.Status)) - Number(DECIDED.has(a.values.Status)))
      .map((r) => r.values.Suggestion)
      .filter(isId);
    const titleIds = [...new Set(wanted)].slice(0, MAX_TITLES);
    const suggestionTitle = new Map<string, string>();
    await Promise.all(
      titleIds.map(async (id) => {
        try {
          const v = await readRecord(identity, SUGGESTION_MODULE_ID, id);
          if (v) suggestionTitle.set(id, suggestionHeadline({ subject: v.Subject, text: v.Description }).title);
        } catch (e) {
          if (e instanceof ReauthRequired) throw e; // anything else: this title falls back below
        }
      }),
    );
    const meetingIds = new Set(meetingRecs.map((m) => m.recordID));

    const byMeeting = new Map<string, AgendaEntry[]>();
    const decisionRows: { meetingId: string; title: string; status: string }[] = [];
    for (const r of entryRecs) {
      const meetingId = isId(r.values.Meeting) ? r.values.Meeting : null;
      const suggestionId = isId(r.values.Suggestion) ? r.values.Suggestion : null;
      const title = suggestionId ? suggestionTitle.get(suggestionId) : undefined;
      if (meetingId) {
        if (!meetingIds.has(meetingId)) continue; // another org's meeting
        const order = r.values.Order !== undefined && r.values.Order !== '' ? Number(r.values.Order) : null;
        const entry: AgendaEntry = {
          id: r.recordID,
          suggestionId,
          order: Number.isFinite(order) ? order : null,
          title: title ?? r.values.Item_Subject ?? 'Agenda item',
          status: r.values.Status || null,
          notes: r.values.Notes || null,
        };
        byMeeting.set(meetingId, [...(byMeeting.get(meetingId) ?? []), entry]);
        if (entry.status && DECIDED.has(entry.status)) decisionRows.push({ meetingId, title: entry.title, status: entry.status });
      }
    }

    const now = Date.now();
    const meetings: ActivityMeeting[] = meetingRecs
      .filter((m) => m.values.StartDateTime && !Number.isNaN(Date.parse(m.values.StartDateTime)))
      .map((m) => {
        const agenda = (byMeeting.get(m.recordID) ?? []).sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9));
        return {
          id: m.recordID,
          title: m.values.Subject || 'Meeting',
          start: m.values.StartDateTime,
          end: m.values.EndDateTime || null,
          location: m.values.Location || null,
          agreed: agenda.filter((a) => a.status === 'Agreed').length,
          actions: 0, // no link from Job to Meeting yet
          actionsDone: 0,
          agenda,
        };
      });

    const meetingById = new Map(meetings.map((m) => [m.id, m]));
    const events: ActivityEvent[] = [];
    for (const m of meetings) {
      if (Date.parse(m.start) >= now) continue;
      events.push({
        id: `m-${m.id}`,
        kind: 'meeting',
        when: m.start,
        text: `Meeting held: ${m.title}.${m.agreed ? ` ${m.agreed} item${m.agreed === 1 ? '' : 's'} agreed.` : ''}`,
      });
    }
    decisionRows.forEach((d, i) => {
      const m = meetingById.get(d.meetingId);
      if (!m || Date.parse(m.start) >= now) return;
      events.push({ id: `d-${i}-${d.meetingId}`, kind: 'decision', when: m.start, text: `${d.title}: ${d.status.toLowerCase()} at ${m.title}.` });
    });

    const data: ActivityData = {
      meetings,
      events,
      decisionsMade: decisionRows.filter((d) => (meetingById.get(d.meetingId) ? Date.parse(meetingById.get(d.meetingId)!.start) < now : false)).length,
    };
    return NextResponse.json(data, { headers: { 'cache-control': 'no-store' } });
  } catch (e) {
    if (e instanceof ReauthRequired) return fail(e.message, 401, { reauth: true });
    console.error('[api/activity] failed:', e);
    return fail('Something went wrong, please try again.', 502);
  }
}
