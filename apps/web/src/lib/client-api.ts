'use client';

import { ApiClientError, createApiClient } from '@kbs/shared';

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

// ADR-015: one refresh at a time per page — concurrent 401s wait for the same request instead of each rotating the cookie
let inFlight: Promise<boolean> | null = null;
/** The server refused the session. Background polls must not ask again and again; the person may sign in from another tab, so coming back to this one asks anew. */
let refused = false;
export const askAgain = () => {
  refused = false;
};
if (typeof window !== 'undefined') {
  window.addEventListener('focus', askAgain);
  document.addEventListener('visibilitychange', askAgain);
}

/** Renews the session cookies. False: the session has ended. Throws when the server did not answer. */
export function refreshOnce(): Promise<boolean> {
  if (refused) return Promise.resolve(false);
  inFlight ??= fetch(`${API}/auth/refresh`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: '{}' })
    .then((res) => {
      if (res.ok) return true;
      if ([400, 401, 403].includes(res.status)) {
        refused = true; // the session has ended
        return false;
      }
      // busy or restarting: the session may still be open, so never report it as ended
      throw new ApiClientError(res.status, { code: 'INTERNAL', message: 'KBS did not answer. Try again.' }, undefined);
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/** Browser client: cookie auth (credentials: include). Refresh is attempted once on 401 (shared across concurrent calls). */
export const clientApi = createApiClient({
  baseUrl: API,
  credentials: 'include',
  onUnauthorized: refreshOnce,
});
