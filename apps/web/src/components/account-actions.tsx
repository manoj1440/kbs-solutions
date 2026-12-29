'use client';

import { LogOut, MonitorX } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { useSignOut } from '@/lib/use-sign-out';

/** F-804: sign out here, or end every session of this account (two-step, no browser dialog). */
export function AccountActions() {
  const [confirming, setConfirming] = useState(false);
  const { signOut, busy, error } = useSignOut();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="outline" disabled={busy} onClick={() => void signOut()}>
        <LogOut />
        Sign out
      </Button>
      {confirming ? (
        <>
          <Button variant="destructive" disabled={busy} onClick={() => void signOut('/auth/logout-all')}>
            <MonitorX />
            Yes, sign out everywhere
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>
            Cancel
          </Button>
        </>
      ) : (
        <Button variant="outline" disabled={busy} onClick={() => setConfirming(true)} className="text-rose-700 hover:text-rose-800">
          <MonitorX />
          Sign out of all devices
        </Button>
      )}
      {error ? (
        <p role="alert" className="w-full text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
