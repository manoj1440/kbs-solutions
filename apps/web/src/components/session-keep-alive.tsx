'use client';

import { useEffect } from 'react';

import { askAgain, refreshOnce } from '@/lib/client-api';

/**
 * F-804: keeps an open web workspace signed in. Renews the session two minutes before the access cookie lapses and
 * when the tab regains focus after a long pause. Cookie-only: the browser never reads a token. Failures are ignored —
 * the next page load takes the /session hop, which explains the outcome.
 */
export function SessionKeepAlive({ accessExpiresInSec }: { accessExpiresInSec: number }) {
  useEffect(() => {
    askAgain(); // a workspace opens only with a live session: forget a refusal from the login page
    const everyMs = Math.max(60, accessExpiresInSec - 120) * 1000;
    let last = Date.now();
    const refresh = async () => {
      try {
        if (await refreshOnce()) last = Date.now();
      } catch {
        /* offline: try again on the next tick or focus */
      }
    };
    // never while hidden: a sleeping laptop wakes for seconds, and a renewal whose reply is lost ends the session (ADR-015)
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, everyMs);
    const onFocus = () => {
      if (document.visibilityState === 'visible' && Date.now() - last > everyMs) void refresh();
    };
    document.addEventListener('visibilitychange', onFocus);
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onFocus);
      window.removeEventListener('focus', onFocus);
    };
  }, [accessExpiresInSec]);
  return null;
}
