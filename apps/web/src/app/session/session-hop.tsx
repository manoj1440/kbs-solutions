'use client';

import { useSearchParams } from 'next/navigation';
import { LogIn, RefreshCw, RotateCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { StatusScreen } from '@/components/status-screen';
import { Button } from '@/components/ui/button';

import { loginUrlFor, safeNext } from '@/lib/session-paths';

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';
/** A sleeping server needs up to about two minutes to start. */
const GIVE_UP_MS = 150_000;

/** Asks a harmless question until the server answers. */
async function serverAwake(): Promise<boolean> {
  const until = Date.now() + GIVE_UP_MS;
  while (Date.now() < until) {
    const ok = await fetch(`${API}/health`, { cache: 'no-store', signal: AbortSignal.timeout(15_000) }).then(
      (r) => r.ok,
      () => false,
    );
    if (ok) return true;
    await new Promise((done) => setTimeout(done, 3000));
  }
  return false;
}

/**
 * Asks the API to renew the session with the httpOnly refresh cookie (the browser attaches it; this code never sees a
 * token), then returns to `next`. A refused refresh goes to login with the reason (session ended / deactivated).
 * The renewal is sent once, and only to a server that answers: one whose reply is lost uses up the token, and sending
 * the old token again later ends the session (ADR-015).
 */
export function SessionHop() {
  const sp = useSearchParams();
  const next = safeNext(sp.get('next'));
  const [state, setState] = useState<'quick' | 'starting' | 'failed'>('quick');
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const t = setTimeout(() => setState('starting'), 4000);
    void (async () => {
      try {
        if (!(await serverAwake())) return setState('failed');
        const res = await fetch(`${API}/auth/refresh`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: '{}' });
        if (res.ok) {
          window.location.replace(next);
          return;
        }
        if (![400, 401, 403].includes(res.status)) {
          setState('failed'); // the server is busy or restarting: the session has not ended
          return;
        }
        const body = (await res.json().catch(() => ({}))) as { error?: { code?: string } };
        window.location.replace(loginUrlFor(body.error?.code ?? null, next));
      } catch {
        // API unreachable: do not pretend the session ended — offer a retry
        setState('failed');
      } finally {
        clearTimeout(t);
      }
    })();
  }, [next]);
  const failed = state === 'failed';
  return (
    <StatusScreen
      icon={RefreshCw}
      busy={!failed}
      tone={failed ? 'amber' : 'teal'}
      role="status"
      title={state === 'starting' ? 'KBS is starting' : 'Restoring your session…'}
      actions={
        failed ? (
          <>
            <Button type="button" onClick={() => window.location.reload()}>
              <RotateCw />
              Try again
            </Button>
            <Button asChild variant="outline">
              <a href={loginUrlFor(null, next)}>
                <LogIn />
                Sign in
              </a>
            </Button>
          </>
        ) : null
      }
    >
      {failed ? (
        <p>We couldn&apos;t reach KBS. Check your connection and try again.</p>
      ) : state === 'starting' ? (
        <p>This can take up to two minutes. Keep this page open; you will continue where you left off.</p>
      ) : (
        <p>One moment — keeping you signed in.</p>
      )}
    </StatusScreen>
  );
}
