'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { fetchNotifications, markAllNotificationsRead, openNotification } from '@/lib/api';
import { fmtRelativeTime } from '@/lib/text';
import type { NotificationsResponse } from '@/lib/types';
import styles from './NotificationBell.module.css';

const POLL_MS = 60_000;

/** The bell in the nav for a signed-in member. AccountMenu renders it only when signed in. */
export default function NotificationBell() {
  const [data, setData] = useState<NotificationsResponse | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  // Goes up with every change made here, so a check that started earlier can't undo it.
  const version = useRef(0);

  const load = useCallback(async () => {
    const started = version.current;
    try {
      const next = await fetchNotifications();
      if (started !== version.current) return;
      setData(next);
      setError(null);
    } catch (e) {
      setError((e as Error).message || 'Could not load your notifications.');
    }
  }, []);

  // Check on page load and every minute, but only while the tab can be seen.
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const sync = () => {
      clearInterval(timer);
      timer = undefined;
      if (document.visibilityState !== 'visible') return;
      load();
      timer = setInterval(load, POLL_MS);
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  async function choose(id: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const href = await openNotification(id);
      version.current++;
      setData((d) =>
        d
          ? {
              unread: Math.max(0, d.unread - (d.notifications.some((n) => n.id === id && n.unread) ? 1 : 0)),
              notifications: d.notifications.map((n) => (n.id === id ? { ...n, unread: false } : n)),
            }
          : d,
      );
      // A full page load, so the link opens even if we're already on that organization's page.
      if (href) window.location.assign(href);
    } catch (e) {
      setError((e as Error).message || 'Could not open that notification.');
    }
    setBusy(false);
  }

  async function readAll() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await markAllNotificationsRead();
      version.current++;
      setData((d) => (d ? { unread: 0, notifications: d.notifications.map((n) => ({ ...n, unread: false })) } : d));
    } catch (e) {
      setError((e as Error).message || 'Could not mark them as read.');
      await load();
    }
    setBusy(false);
  }

  const count = data?.unread ?? 0;

  return (
    <div className={styles.root} ref={root} data-notification-bell>
      <button
        ref={button}
        type="button"
        className={styles.bell}
        aria-label={count ? `Notifications, ${count} unread` : 'Notifications'}
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => {
          if (!open) load();
          setOpen(!open);
        }}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 9a6 6 0 0 1 12 0c0 6 2 7 2 8H4c0-1 2-2 2-8Z" />
          <path d="M10 20a2 2 0 0 0 4 0" />
        </svg>
        {count > 0 ? (
          <span className={styles.badge} aria-hidden="true">
            {count > 9 ? '9+' : count}
          </span>
        ) : null}
      </button>

      {open ? (
        <div id={menuId} className={styles.menu} role="dialog" aria-label="Notifications">
          <div className={styles.head}>
            <span className={styles.title}>Notifications</span>
            {count > 0 ? (
              <button type="button" className={styles.readAll} onClick={readAll} disabled={busy}>
                Mark all as read
              </button>
            ) : null}
          </div>
          {error ? (
            <p className={styles.error} role="alert">
              {error}
            </p>
          ) : null}
          {!data ? (
            error ? null : <p className={styles.note}>Loading…</p>
          ) : data.notifications.length === 0 ? (
            <p className={styles.note}>No notifications yet.</p>
          ) : (
            <ul className={styles.list}>
              {data.notifications.map((n) => (
                <li key={n.id}>
                  <button type="button" className={`${styles.item} ${n.unread ? styles.unread : ''}`} onClick={() => choose(n.id)} disabled={busy}>
                    <span className={styles.dot} aria-hidden="true" />
                    <span className={styles.body}>
                      <span className={styles.message}>
                        {n.message}
                        {n.unread ? <span className={styles.srOnly}> (unread)</span> : null}
                      </span>
                      {n.comment ? <span className={styles.comment}>{n.comment}</span> : null}
                      <span className={styles.meta}>{[n.actor, fmtRelativeTime(n.createdAt)].filter(Boolean).join(' · ')}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
