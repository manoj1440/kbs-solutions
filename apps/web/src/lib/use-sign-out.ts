'use client';

import { ApiClientError } from '@kbs/shared';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { clientApi } from '@/lib/client-api';

/**
 * Only the API can end a session, so leave for the login page only once it answered. When it cannot be reached the
 * session is still open (on a shared PC the next person would be signed in): stay here and say so.
 */
export function useSignOut() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signOut = async (path: '/auth/logout' | '/auth/logout-all' = '/auth/logout') => {
    setBusy(true);
    setError(null);
    let reason = 'signed-out';
    try {
      await clientApi.post(path, {});
    } catch (e) {
      // refused = this session had already ended; anything else = no answer, still signed in
      if (!(e instanceof ApiClientError && (e.status === 401 || e.status === 403))) {
        setBusy(false);
        setError('You are still signed in because KBS did not answer. Try signing out again.');
        return;
      }
      reason = 'session-expired';
    }
    router.replace(`/login?reason=${reason}`);
    router.refresh();
  };
  return { signOut, busy, error };
}
