'use client';

import { createPortal } from 'react-dom';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { fetchTeams, setSuggestionTeam } from '@/lib/api';
import { fmtProjectDate, SHOW_SUGGESTION_STATUS, suggestionHeadline } from '@/lib/text';
import type { Suggestion } from '@/lib/types';
import Comments from './Comments';
import PanelMetaRow, { PanelTag } from './PanelMetaRow';
import VoteControl from './VoteControl';

/** The progress bar's stages, in order. These are the Suggestion module's Status options
 *  (New, Reviewed, Promoted, Dismissed) minus Dismissed, which ends a suggestion rather than
 *  moving it along, so it shows as a plain label with no bar. If the module's options change,
 *  change this list to match. */
const STAGES = ['New', 'Reviewed', 'Promoted'];

/** The status pill's colour, matching the proposal and project pills: still open in the accent,
 *  Promoted in green, Dismissed in red. */
const suggestionStatusClass = (status: string) => {
  const k = status.trim().toLowerCase();
  if (k === 'promoted') return 'done';
  if (k === 'dismissed') return 'off';
  return 'prog';
};

// Same link the item, project and transaction pages have, to this record in Corteza's own UI.
const CORTEZA_SUGGESTION_RECORD_URL = 'https://app.democracydistributed.com/compose/ns/DD/pages/404436937705783297/record';

/**
 * Suggestion detail: a right-hand panel on wide screens, a full-width bottom sheet on phones.
 * Same pattern (and the same pj-* styles) as the task panel on the Projects tab.
 * Prev/next step through the suggestions in the order the list shows them.
 */
export default function SuggestionPanel({
  orgId,
  list,
  index,
  onClose,
  onStep,
  onVote,
  onTeamSet,
  onCommentCount,
  votingIds,
}: {
  /** The org page this tab is on; the share link points back to it. */
  orgId: string;
  list: Suggestion[];
  index: number;
  onClose: () => void;
  onStep: (d: number) => void;
  onVote: (s: Suggestion, dir: 'up' | 'down') => void;
  /** Called once a team has been saved, so the list and filter pills update too. */
  onTeamSet: (s: Suggestion, team: string) => void;
  /** Called with the number of comments once they load or change. */
  onCommentCount: (s: Suggestion, count: number) => void;
  /** Suggestions with a vote still being saved. */
  votingIds: Set<string>;
}) {
  // Play the exit animation, then unmount.
  const [closing, setClosing] = useState(false);
  const requestClose = useCallback(() => {
    if (closing) return;
    setClosing(true);
    window.setTimeout(onClose, 220);
  }, [closing, onClose]);

  const closeRef = useRef<HTMLButtonElement>(null);

  // "+ Add team": for a suggestion with no team, anyone can pick one from the org's teams.
  const [pickerOpen, setPickerOpen] = useState(false);
  const [teams, setTeams] = useState<{ id: string; name: string }[] | null>(null);
  const [teamBusy, setTeamBusy] = useState(false);
  const [teamError, setTeamError] = useState<string | null>(null);
  const currentId = list[index]?.suggestionId;
  // Stepping to another suggestion closes the picker.
  useEffect(() => {
    setPickerOpen(false);
    setTeamError(null);
  }, [currentId]);
  const openPicker = () => {
    setPickerOpen((o) => !o);
    setTeamError(null);
    if (!teams) fetchTeams(orgId).then(setTeams).catch((e: Error) => setTeamError(e.message || 'Could not load teams.'));
  };
  const chooseTeam = async (sugg: Suggestion, teamId: string) => {
    if (!sugg.suggestionId || teamBusy) return;
    setTeamBusy(true);
    setTeamError(null);
    try {
      const r = await setSuggestionTeam(sugg.suggestionId, teamId);
      if (r.department) onTeamSet(sugg, r.department);
      setPickerOpen(false);
    } catch (e) {
      setTeamError((e as Error).message || 'Could not save the team.');
    } finally {
      setTeamBusy(false);
    }
  };

  // Share: the deep link (?tab=suggestions&suggestion=<id>) that opens this panel on load.
  // On phones and tablets (touch as the main input) it opens the device's native share sheet.
  // On desktop it just copies the link: the OS sheet there is slow and unfamiliar.
  const [shareState, setShareState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const shareTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(shareTimer.current), []);
  const shareLink = async (suggestionId: string, shareTitle: string) => {
    const url = `${window.location.origin}/org/${encodeURIComponent(orgId)}?tab=suggestions&suggestion=${encodeURIComponent(suggestionId)}`;
    const data = { title: shareTitle, text: shareTitle, url };
    const touchFirst = window.matchMedia('(pointer: coarse)').matches;
    if (touchFirst && typeof navigator.share === 'function' && (!navigator.canShare || navigator.canShare(data))) {
      try {
        await navigator.share(data);
        setFoot('none');
        return;
      } catch (e) {
        // Closing the sheet is not an error; any other failure falls through to copying.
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
  };

  // Footer actions. Add to agenda, Turn into proposal and Decline have nothing behind them yet
  // (no agenda write route, no Proposal Manager role), so they open a plain "not available yet"
  // note rather than pretend to save anything.
  const [foot, setFoot] = useState<'none' | 'menu' | 'blocked'>('none');
  const [blockedTitle, setBlockedTitle] = useState('');
  const [blockedBody, setBlockedBody] = useState('');
  const openBlocked = (title: string, body: string) => {
    setBlockedTitle(title);
    setBlockedBody(body);
    setFoot('blocked');
  };
  // Stepping to another suggestion closes any open menu or note.
  useEffect(() => setFoot('none'), [currentId]);

  useEffect(() => {
    const prevFocus = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    return () => {
      document.body.style.overflow = prevOverflow;
      prevFocus?.focus?.();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Arrows and Escape belong to the comment box while typing in it.
      if (e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Escape') {
        if (foot !== 'none') setFoot('none');
        else requestClose();
      } else if (e.key === 'ArrowLeft' && index > 0) onStep(-1);
      else if (e.key === 'ArrowRight' && index < list.length - 1) onStep(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [requestClose, onStep, index, list.length, foot]);

  const s = list[index];
  if (!s) return null;

  const { title, body } = suggestionHeadline(s);
  const lines = body
    .split('\n')
    .map((t) => t.trim())
    .filter(Boolean)
    // Older requests repeated the org's address and ID in the text; the Organization link below replaces both.
    .filter((t) => !(s.sourceOrgId && /^Org (page|ID):/i.test(t)))
    .map((t) => ({ text: t.replace(/^\*\s+/, ''), bullet: /^\*\s+/.test(t) }));

  const submitted = fmtProjectDate(s.createdAt);
  const stageIdx = SHOW_SUGGESTION_STATUS ? STAGES.findIndex((x) => x.toLowerCase() === (s.status ?? '').trim().toLowerCase()) : -1;
  // The org's name in the text is a link to its page. The name is the one saved in the subject
  // when the request was made ("Financial data request: <name>"), and the link goes by the org's
  // ID, so a later rename never breaks it: the link still works, it just shows the old name.
  const orgName = s.sourceOrgId ? title.replace(/^Financial data request:\s*/i, '').trim() : '';
  const withOrgLink = (t: string): ReactNode => {
    const at = orgName && orgName !== title ? t.indexOf(orgName) : -1;
    if (at < 0 || !s.sourceOrgId) return t;
    return (
      <>
        {t.slice(0, at)}
        <a className="sugg-org-link" href={`/org/${encodeURIComponent(s.sourceOrgId)}`}>
          {orgName}
        </a>
        {t.slice(at + orgName.length)}
      </>
    );
  };

  // The org accent lives on an ancestor ([data-org-type]) the portal leaves behind; the detail
  // row carries it across so its tags match the proposal and project panels.
  const orgType = document.querySelector('[data-org-type]')?.getAttribute('data-org-type') ?? undefined;

  // Portal to <body>: an ancestor with a transform would otherwise anchor position:fixed to itself.
  return createPortal(
    <>
      <div className={'pj-scrim' + (closing ? ' out' : '')} onClick={requestClose} />
      <div className={'pj-panel sugg-panel' + (closing ? ' out' : '')} role="dialog" aria-modal="true" aria-label={title}>
        <div className="pj-panel-grab" aria-hidden="true">
          <span />
        </div>
        <div className="pj-panel-head">
          <div className="pj-panel-crumb">
            <span>Suggestion</span>
          </div>
          {list.length > 1 ? (
            <div className="pj-panel-nav">
              <button aria-label="Previous suggestion" disabled={index === 0} onClick={() => onStep(-1)}>
                ‹
              </button>
              <span>
                {index + 1}/{list.length}
              </span>
              <button aria-label="Next suggestion" disabled={index === list.length - 1} onClick={() => onStep(1)}>
                ›
              </button>
            </div>
          ) : null}
          <button ref={closeRef} className="pj-panel-x" aria-label="Close" onClick={requestClose}>
            ×
          </button>
        </div>

        <div className="pj-panel-body">
          <h3 className="pj-panel-title" style={{ marginBottom: 12 }}>
            {title}
          </h3>

          <PanelMetaRow
            person={s.author ? { name: s.author, anonymous: s.anonymous } : null}
            date={submitted}
            status={SHOW_SUGGESTION_STATUS ? s.status : null}
            statusClass={s.status ? suggestionStatusClass(s.status) : undefined}
            number={s.ref}
            orgType={orgType}
          >
            {s.department || s.category ? <PanelTag>{s.department || s.category}</PanelTag> : null}
            {!s.department && s.suggestionId ? (
              <span className="sugg-team-add">
                <button type="button" className="sugg-chip sugg-chip-add" aria-expanded={pickerOpen} onClick={openPicker}>
                  + Add team
                </button>
                {pickerOpen ? (
                  <div className="sugg-team-menu" role="listbox" aria-label="Choose a team">
                    {!teams && !teamError ? <div className="sugg-team-note">Loading teams…</div> : null}
                    {teams && teams.length === 0 ? <div className="sugg-team-note">This organization has no teams set up yet.</div> : null}
                    {teams?.map((t) => (
                      <button key={t.id} type="button" role="option" aria-selected={false} disabled={teamBusy} onClick={() => chooseTeam(s, t.id)}>
                        {t.name}
                      </button>
                    ))}
                    {teamError ? <div className="sugg-team-note sugg-team-err">{teamError}</div> : null}
                  </div>
                ) : null}
              </span>
            ) : null}
          </PanelMetaRow>

          {lines.length ? (
            lines.map((l, i) =>
              l.bullet ? (
                <div className="sugg-panel-bullet" key={i}>
                  <span aria-hidden="true" />
                  <span>{l.text}</span>
                </div>
              ) : (
                <p className="sugg-panel-desc" key={i}>
                  {withOrgLink(l.text)}
                </p>
              ),
            )
          ) : (
            <p className="sugg-panel-desc pj-empty">No description yet.</p>
          )}

          {stageIdx >= 0 ? <div className="sugg-panel-rule" /> : null}

          {stageIdx >= 0 ? (
            <ol
              className="pj-steps"
              aria-label={`Status: ${s.status}`}
              style={{ gridTemplateColumns: `repeat(${STAGES.length}, 1fr)` }}
            >
              {STAGES.map((st, i) => (
                <li
                  key={st}
                  className={i < stageIdx ? 'past' : i === stageIdx ? 'now' : ''}
                  aria-current={i === stageIdx ? 'step' : undefined}
                >
                  <i />
                  {st}
                </li>
              ))}
            </ol>
          ) : null}

          {s.suggestionId ? (
            <div className="pj-panel-foot sugg-panel-foot">
              <VoteControl horizontal score={s.score ?? 0} myVote={s.myVote} busy={votingIds.has(s.suggestionId)} onVote={(dir) => onVote(s, dir)} />
              {s.commentCount != null ? (
                <button
                  type="button"
                  className="cmt-bar-count"
                  aria-label={s.commentCount === 1 ? '1 comment' : `${s.commentCount} comments`}
                  onClick={(e) => e.currentTarget.closest('.pj-panel-body')?.querySelector('.cmt')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M21 11.5a8.4 8.4 0 0 1-12.3 7.4L3 21l2.1-5.7A8.4 8.4 0 1 1 21 11.5z" />
                  </svg>
                  {s.commentCount}
                </button>
              ) : null}
              <div className="sugg-foot-actions">
                {foot === 'menu' ? (
                  <div className="sugg-foot-pop sugg-foot-menu" role="menu" aria-label="More actions">
                    <button type="button" role="menuitem" onClick={() => shareLink(s.suggestionId!, title)} aria-live="polite">
                      {shareState === 'copied' ? 'Link copied ✓' : shareState === 'failed' ? 'Copy failed' : 'Share'}
                    </button>
                    <button type="button" role="menuitem" onClick={() => openBlocked('Turning this into a proposal', 'This feature is coming soon.')}>
                      Turn into proposal
                    </button>
                    <button type="button" role="menuitem" onClick={() => openBlocked('Turning this into a project', 'This feature is coming soon.')}>
                      Turn into project
                    </button>
                    <button type="button" role="menuitem" onClick={() => openBlocked('Declining with a reason', 'This feature is coming soon.')}>
                      Decline with a reason
                    </button>
                    <a
                      role="menuitem"
                      className="sugg-foot-menu-muted"
                      href={`${CORTEZA_SUGGESTION_RECORD_URL}/${encodeURIComponent(s.suggestionId)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setFoot('none')}
                    >
                      View record ↗
                    </a>
                  </div>
                ) : null}
                {foot === 'blocked' ? (
                  <div className="sugg-foot-pop sugg-foot-blocked" role="dialog" aria-label="Not available yet">
                    <strong>{blockedTitle}</strong>
                    <p>{blockedBody}</p>
                    <button type="button" className="sugg-foot-close" onClick={() => setFoot('none')}>
                      Close
                    </button>
                  </div>
                ) : null}
                <button
                  type="button"
                  className="sugg-agenda-btn"
                  onClick={() => openBlocked('Adding to the agenda', 'Putting suggestions on a meeting agenda is coming soon. Nothing was saved.')}
                >
                  Add to agenda →
                </button>
                <button type="button" className="sugg-circle-btn" aria-label="More actions" aria-haspopup="menu" aria-expanded={foot === 'menu'} onClick={() => setFoot(foot === 'menu' ? 'none' : 'menu')}>
                  ⋯
                </button>
              </div>
            </div>
          ) : null}

          {s.suggestionId ? <Comments key={s.suggestionId} target="suggestion" targetId={s.suggestionId} onCount={(n) => onCommentCount(s, n)} /> : null}
        </div>
      </div>
    </>,
    document.body,
  );
}
