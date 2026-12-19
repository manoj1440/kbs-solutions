'use client';

import { useSearchParams } from 'next/navigation';
import { LogIn, RefreshCw, RotateCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { StatusScreen } from '@/components/status-screen';
import { Button } from '@/components/ui/button';

import { loginUrlFor, safeNext } from '@/lib/session-paths';

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

/**
 * Asks the API to renew the session with the httpOnly refresh cookie (the browser attaches it; this code never sees a
 * token), then returns to `next`. A refused refresh goes to login with the reason (session ended / deactivated).
 */
export function SessionHop() {
  const sp = useSearchParams();
  const next = safeNext(sp.get('next'));
  const [slow, setSlow] = useState(false);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const t = setTimeout(() => setSlow(true), 4000);
    void (async () => {
      try {
        const res = await fetch(`${API}/auth/refresh`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: '{}' });
        if (res.ok) {
          window.location.replace(next);
          return;
        }
        if (![400, 401, 403].includes(res.status)) {
          setSlow(true); // the server is busy or restarting: the session has not ended
          return;
        }
        const body = (await res.json().catch(() => ({}))) as { error?: { code?: string } };
        window.location.replace(loginUrlFor(body.error?.code ?? null, next));
      } catch {
        // API unreachable: do not pretend the session ended — offer a retry
        setSlow(true);
      } finally {
        clearTimeout(t);
      }
    })();
  }, [next]);
  return (
    <StatusScreen
      icon={RefreshCw}
      busy={!slow}
      tone={slow ? 'amber' : 'teal'}
      role="status"
      title="Restoring your session…"
      actions={
        slow ? (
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
      {slow ? <p>We couldn&apos;t reach KBS. Check your connection and try again.</p> : <p>One moment — keeping you signed in.</p>}
    </StatusScreen>
  );
}
