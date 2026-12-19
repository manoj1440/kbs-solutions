'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { type FormEvent, type MouseEvent, useEffect, useState } from 'react';

/** Gives up if a navigation never ends (offline, server gone), so the last results are readable again. Longer than the API needs to wake up (about 50 s). */
const GIVE_UP_MS = 90_000;

/** True when following `target` from `current` (both `path?query`) keeps the page and changes only its query: a filter, tab, period or page. */
export function changesResultsOnly(target: string, current: string) {
  const [a, b] = [target, current].map((u) => new URL(u, 'http://x'));
  return a.pathname === b.pathname && a.searchParams.toString() !== b.searchParams.toString(); // %20 and + are the same query
}

/**
 * F-827: whether this page's next results are on their way. Next.js shows `loading.tsx` only for a new page, not for a new
 * query, so the old rows would stay as if the filter did nothing. The shell puts the handlers around every page; what turns
 * into a skeleton is in globals.css (`data-results`).
 */
export function useResultsLoading() {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const current = query ? `${pathname}?${query}` : pathname;
  const [leaving, setLeaving] = useState<string | null>(null);
  if (leaving !== null && leaving !== current) setLeaving(null); // the new results are here

  useEffect(() => {
    if (leaving === null) return;
    const t = setTimeout(() => setLeaving(null), GIVE_UP_MS);
    return () => clearTimeout(t);
  }, [leaving]);

  const start = (target: string) => {
    if (changesResultsOnly(target, current)) setLeaving(current);
  };

  return {
    loading: leaving !== null,
    handlers: {
      onClickCapture(e: MouseEvent) {
        const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
        if (!(a instanceof HTMLAnchorElement) || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        if (a.origin !== window.location.origin || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
        start(a.pathname + a.search);
      },
      onSubmitCapture(e: FormEvent) {
        const form = e.target;
        // only `next/form` filters have a page as their action; saving forms have none
        if (!(form instanceof HTMLFormElement) || !form.getAttribute('action')?.startsWith('/')) return;
        const q = new URLSearchParams();
        for (const [k, v] of new FormData(form, (e.nativeEvent as SubmitEvent).submitter)) if (typeof v === 'string') q.append(k, v);
        start(`${form.getAttribute('action')}?${q.toString()}`);
      },
    },
  };
}
