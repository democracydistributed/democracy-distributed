'use client';

import Link from 'next/link';
import { signIn } from 'next-auth/react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { deleteComment, editComment, fetchComments, postComment } from '@/lib/api';
import { isMentioned, splitMentions } from '@/lib/mentions';
import { fmtRelativeTime } from '@/lib/text';
import type { Comment, CommentTarget, CommentsResponse, MentionMember } from '@/lib/types';
import { useViewer } from '@/lib/viewer';
import MentionTextarea from './MentionTextarea';
import { profileHref } from './PanelMetaRow';

/** How many of the newest comments show before the older ones are folded away. */
const SHOWN = 2;
const MAX_LENGTH = 5000;

const plural = (n: number) => `${n} comment${n === 1 ? '' : 's'}`;

/** What each target is called in the app. */
const NOUN: Record<CommentTarget, string> = { suggestion: 'suggestion', item: 'proposal', project: 'project' };

/** The comment block for one suggestion, proposal or project. Give it a `key` of the
 *  target's ID, so a draft or an open menu never carries over to another one. */
export default function Comments({ target, targetId, onCount }: { target: CommentTarget; targetId: string; onCount?: (n: number) => void }) {
  const [data, setData] = useState<CommentsResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [composing, setComposing] = useState(false);
  const [draft, setDraft] = useState('');
  // Everyone picked from the @ list while writing this draft.
  const picked = useRef<MentionMember[]>([]);
  // At most one comment at a time has its menu, edit box or delete question open.
  const [active, setActive] = useState<{ id: string; mode: 'menu' | 'edit' | 'delete' } | null>(null);
  const [editText, setEditText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const d = await fetchComments(target, targetId);
    setData(d);
    setLoadError(null);
    onCount?.(d.comments.length);
    // onCount is left out on purpose: it changes on every render of the list behind.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, targetId]);

  useEffect(() => {
    load().catch((e: Error) => setLoadError(e.message || 'Could not load the comments.'));
  }, [load]);

  // If the login ends while the panel is open, reload so it stops saying "Posting as ...".
  const viewer = useViewer();
  const shownAs = data?.viewer.name;
  useEffect(() => {
    if (viewer === null && shownAs) load().catch(() => {});
  }, [viewer, shownAs, load]);

  // A link to one comment (?comment=<id>, e.g. from a notification): show it and scroll to it, once.
  const linked = useRef<string | null>(null);
  const [linkedId, setLinkedId] = useState<string | null>(null);
  useEffect(() => {
    const want = new URLSearchParams(window.location.search).get('comment');
    if (!want || linked.current === want || !data?.comments.some((c) => c.id === want)) return;
    linked.current = want;
    setExpanded(true);
    setLinkedId(want);
  }, [data]);
  useEffect(() => {
    if (!linkedId) return;
    // Wait for the panel to finish sliding in before scrolling it.
    const timer = setTimeout(() => document.getElementById(`comment-${linkedId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 400);
    return () => clearTimeout(timer);
  }, [linkedId]);

  /** Runs one save, then reloads the list. Returns true if the save worked. */
  async function save(action: () => Promise<void>, done: string): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (e) {
      setError((e as Error).message || 'Something went wrong, please try again.');
      setBusy(false);
      return false;
    }
    // The save worked, so a failed reload must not read as a failed save.
    await load().catch(() => setLoadError('Saved, but the list could not be refreshed. Close and reopen to see it.'));
    setNotice(done);
    setBusy(false);
    return true;
  }

  const viewerName = data?.viewer.name ?? null;

  async function post() {
    const text = draft.trim();
    if (!text) return;
    // Only the people whose @Name is still in the text, each once. Never for an anonymous comment.
    const mentions = viewerName ? [...new Set(picked.current.filter((m) => isMentioned(text, m.name)).map((m) => m.id))] : [];
    if (await save(() => postComment(target, targetId, text, !!viewerName, mentions), viewerName ? 'Comment posted.' : 'Posted as Anonymous.')) {
      picked.current = [];
      setDraft('');
      setComposing(false);
    }
  }

  async function saveEdit(c: Comment) {
    const text = editText.trim();
    if (!text) return;
    if (text === c.text) return setActive(null);
    if (await save(() => editComment(c.id, text), 'Comment updated.')) setActive(null);
  }

  async function remove(c: Comment) {
    if (await save(() => deleteComment(c.id), 'Comment deleted.')) setActive(null);
  }

  // Escape closes the box being typed in, not the whole panel.
  const escape = (close: () => void) => (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  };

  if (!data) {
    return (
      <section className="cmt" aria-label="Comments">
        <h4 className="cmt-head">Comments</h4>
        {loadError ? <p className="cmt-error">{loadError}</p> : <p className="cmt-muted">Loading comments…</p>}
      </section>
    );
  }

  const all = data.comments;
  const hidden = expanded ? 0 : Math.max(0, all.length - SHOWN);
  const initial = (c: { author: string; anonymous: boolean }) => (c.anonymous ? '?' : c.author[0].toUpperCase());

  return (
    <section className="cmt" aria-label="Comments">
      <div className="cmt-top">
        <h4 className="cmt-head">{all.length ? plural(all.length) : 'Comments'}</h4>
        {all.length > 1 ? <span className="cmt-muted">Oldest first</span> : null}
      </div>

      {loadError ? <p className="cmt-error">{loadError}</p> : null}
      {all.length === 0 ? <p className="cmt-muted">No comments yet. Start the conversation about this {NOUN[target]}.</p> : null}
      {hidden > 0 ? (
        <button type="button" className="cmt-earlier" onClick={() => setExpanded(true)}>
          View {hidden === 1 ? '1 earlier comment' : `${hidden} earlier comments`}
        </button>
      ) : null}

      {all.slice(hidden).map((c) => {
        const mode = active?.id === c.id ? active.mode : null;
        // Same rule as the suggestion's author: anonymous and member_xxxx names have no page.
        const href = profileHref(c.author, c.anonymous);
        return (
          <div className={`cmt-row${linkedId === c.id ? ' linked' : ''}`} key={c.id} id={`comment-${c.id}`}>
            <div className="cmt-avatar" aria-hidden="true">
              {initial(c)}
            </div>
            <div className="cmt-main">
              {mode === 'edit' ? (
                <div className="cmt-editor" onKeyDown={escape(() => setActive(null))}>
                  <textarea className="cmt-input" aria-label="Edit comment" autoFocus maxLength={MAX_LENGTH} value={editText} onChange={(e) => setEditText(e.target.value)} />
                  <div className="cmt-links">
                    <button type="button" className="cmt-link accent" disabled={busy || !editText.trim()} onClick={() => saveEdit(c)}>
                      {busy ? 'Saving…' : 'Save'}
                    </button>
                    <button type="button" className="cmt-link" onClick={() => setActive(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="cmt-line">
                  <div className="cmt-bubble">
                    <div className="cmt-name">
                      {href ? (
                        <Link href={href} title={`See ${c.author}'s profile`}>
                          {c.author}
                        </Link>
                      ) : (
                        c.author
                      )}
                      {c.mine ? ' (you)' : null}
                    </div>
                    <p className="cmt-text">
                      {splitMentions(c.text, c.mentions).map((part, i) =>
                        part.mention ? (
                          <span className="cmt-mention" key={i}>
                            {part.text}
                          </span>
                        ) : (
                          part.text
                        ),
                      )}
                    </p>
                  </div>
                  {c.canEdit || c.canDelete ? (
                    <button
                      type="button"
                      className="cmt-more"
                      aria-label="More for this comment"
                      aria-expanded={mode === 'menu'}
                      onClick={() => {
                        setError(null);
                        setActive(mode === 'menu' ? null : { id: c.id, mode: 'menu' });
                      }}
                    >
                      ⋯
                    </button>
                  ) : null}
                </div>
              )}

              {mode === 'menu' ? (
                <div className="cmt-menu">
                  {c.canEdit ? (
                    <button
                      type="button"
                      onClick={() => {
                        setEditText(c.text);
                        setActive({ id: c.id, mode: 'edit' });
                      }}
                    >
                      Edit
                    </button>
                  ) : null}
                  {c.canDelete ? (
                    <button type="button" className="danger" onClick={() => setActive({ id: c.id, mode: 'delete' })}>
                      Delete
                    </button>
                  ) : null}
                </div>
              ) : null}

              {mode === 'delete' ? (
                <div className="cmt-confirm" role="alert">
                  <span>{c.mine ? 'Delete your comment?' : c.anonymous ? 'Delete this anonymous comment?' : `Delete ${c.author}’s comment?`}</span>
                  <button type="button" className="cmt-link danger" disabled={busy} onClick={() => remove(c)}>
                    {busy ? 'Deleting…' : 'Delete'}
                  </button>
                  <button type="button" className="cmt-link" onClick={() => setActive(null)}>
                    Keep
                  </button>
                </div>
              ) : mode !== 'edit' ? (
                <div className="cmt-time">
                  {c.createdAt ? <span>{fmtRelativeTime(c.createdAt)}</span> : null}
                  {c.edited ? <span>Edited</span> : null}
                </div>
              ) : null}
            </div>
          </div>
        );
      })}

      <div className="cmt-row">
        <div className="cmt-avatar new" aria-hidden="true">
          {viewerName ? viewerName[0].toUpperCase() : '?'}
        </div>
        <div className="cmt-main">
          {!composing ? (
            <button
              type="button"
              className="cmt-closed"
              onClick={() => {
                setComposing(true);
                setActive(null);
                setNotice(null);
                setError(null);
              }}
            >
              {draft.trim() || (all.length ? 'Write a comment…' : 'Be the first to comment…')}
            </button>
          ) : (
            <div className="cmt-editor" onKeyDown={escape(() => setComposing(false))}>
              {viewerName ? (
                <MentionTextarea
                  className="cmt-input"
                  aria-label="Write a comment"
                  autoFocus
                  maxLength={MAX_LENGTH}
                  placeholder="Write a comment… type @ to tag someone"
                  value={draft}
                  onChange={setDraft}
                  onPick={(m) => picked.current.push(m)}
                />
              ) : (
                <textarea
                  className="cmt-input"
                  aria-label="Write a comment"
                  autoFocus
                  maxLength={MAX_LENGTH}
                  placeholder="Write a comment…"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                />
              )}
              <div className="cmt-compose-foot">
                <span className="cmt-muted">
                  {viewerName ? (
                    `Posting as ${viewerName}`
                  ) : (
                    <>
                      Posting as Anonymous. You can’t edit or delete it later.{' '}
                      <button type="button" className="cmt-link accent inline" onClick={() => signIn('corteza', { callbackUrl: window.location.href })}>
                        Sign in
                      </button>
                    </>
                  )}
                </span>
                <span className="cmt-compose-btns">
                  <button
                    type="button"
                    className="cmt-link"
                    onClick={() => {
                      setComposing(false);
                      picked.current = [];
                      setDraft('');
                      setError(null);
                    }}
                  >
                    Cancel
                  </button>
                  <button type="button" className="cmt-post" disabled={busy || !draft.trim()} onClick={post}>
                    {busy ? 'Posting…' : 'Post'}
                  </button>
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {error ? (
        <p className="cmt-error" role="alert">
          {error}
        </p>
      ) : notice ? (
        <p className="cmt-notice" role="status">
          {notice}
        </p>
      ) : null}
    </section>
  );
}
