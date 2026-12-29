'use client';

import { Button } from '@/components/ui/button';
import { useSignOut } from '@/lib/use-sign-out';

export function LogoutButton() {
  const { signOut, busy, error } = useSignOut();
  return (
    <>
      <Button variant="outline" size="sm" disabled={busy} onClick={() => void signOut()}>
        Sign out
      </Button>
      {error ? (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </>
  );
}
