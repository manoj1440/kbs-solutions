'use client';

import { ApiClientError, type BankMatchCorrectionPreview, type BankMatchCorrectionResult, createKeyKeeper } from '@kbs/shared';
import { Info, TriangleAlert, Unlink } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Callout, Field, IconTile, selectClass } from '@/components/ui/kit';
import { clientApi } from '@/lib/client-api';

const failure = (e: unknown, fallback: string) => (e instanceof ApiClientError ? e.message : fallback);

/** F-831 (Admin): takes a wrongly matched bank application off this lead, after showing exactly what that changes. */
export function CorrectBankMatch({ leadId, confirmed }: { leadId: string; confirmed: boolean }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [toLead, setToLead] = useState('');
  const [reason, setReason] = useState('');
  /** only asked when the lead carries more than one bank application */
  const [picked, setPicked] = useState('');
  /** the answer and the lead it was asked for: an older answer never counts for what is typed now */
  const [seen, setSeen] = useState<{ asked: string; data: BankMatchCorrectionPreview } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [keys] = useState(createKeyKeeper);
  const wanted = toLead.trim().toUpperCase();

  useEffect(() => {
    if (!open) return;
    let current = true;
    const timer = setTimeout(
      () => {
        clientApi
          .get<BankMatchCorrectionPreview>(`/leads/${leadId}/bank-match-correction${wanted ? `?toLead=${encodeURIComponent(wanted)}` : ''}`)
          .then((r) => {
            if (!current) return;
            setSeen({ asked: wanted, data: r.data });
            setMsg(null);
          })
          .catch((e: unknown) => {
            if (current) setMsg(failure(e, 'Could not check this lead. Close this window and try again.'));
          });
      },
      wanted ? 400 : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [open, wanted, leadId]);

  const p = seen?.data ?? null;
  const checked = seen?.asked === wanted;
  const several = (p?.applications.length ?? 0) > 1;
  const wrong = several ? p?.applications.find((a) => a[0]?.value === picked) : p?.applications[0];
  const target = checked ? p?.target : null;
  const ready = !!p && !p.blocked && checked && (!wanted || !!target) && !!wrong && reason.trim().length >= 5;

  const submit = async () => {
    if (busy || !ready) return;
    setBusy(true);
    setMsg(null);
    const body = { reason: reason.trim(), ...(wanted ? { toLead: wanted } : {}), ...(several && wrong?.[0] ? { reference: wrong[0].value } : {}) };
    try {
      const { data } = await clientApi.post<BankMatchCorrectionResult>(`/leads/${leadId}/bank-match-correction`, body, keys.keyFor(body));
      keys.reset();
      setDone(`${data.movedTo ? `Match moved to ${data.movedTo}.` : 'Match removed.'}${data.waitingForNextUpload ? ' Its bank status will appear there after the next bank sheet upload.' : ''}`);
      dialog.current?.close();
      setToLead('');
      setReason('');
      router.refresh();
    } catch (e) {
      setMsg(failure(e, 'Could not correct the match. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {confirmed ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setMsg(null);
            setDone(null);
            setSeen(null);
            setPicked('');
            setOpen(true);
            dialog.current?.showModal();
          }}
        >
          <Unlink aria-hidden="true" />
          Correct match
        </Button>
      ) : null}
      {done ? (
        <p role="status" className="text-sm text-fg-2">
          {done}
        </p>
      ) : null}
      <dialog
        ref={dialog}
        aria-labelledby="correct-match-title"
        onClose={() => setOpen(false)}
        className="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-2xl border border-border bg-card p-6 text-foreground shadow-xl backdrop:bg-black/45 backdrop:backdrop-blur-[2px]"
      >
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="flex items-start gap-3">
            <IconTile icon={Unlink} tone="indigo" />
            <div className="min-w-0">
              <h2 id="correct-match-title" className="text-lg font-semibold text-foreground">
                Correct bank match
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">Use this when the bank status on this lead belongs to a different customer.</p>
            </div>
          </div>

          {!p && !msg ? (
            <p role="status" className="text-sm text-muted-foreground">
              Checking this lead…
            </p>
          ) : null}

          {p?.blocked ? (
            <Callout tone="warning" icon={Info}>
              {p.blocked}
            </Callout>
          ) : null}

          {p && !p.blocked ? (
            <>
              {several ? (
                <Field label="Which reference is wrong?" htmlFor="correct-match-which" hint="This lead carries more than one bank application. The other one stays, and its status and payout are worked out again.">
                  <select id="correct-match-which" required disabled={busy} className={selectClass} value={picked} onChange={(e) => setPicked(e.target.value)}>
                    <option value="">Select a reference</option>
                    {p.applications.map((a) => (
                      <option key={a[0]?.value} value={a[0]?.value}>
                        {a.map((r) => r.value).join(' and ')}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : null}
              <div className="grid gap-2.5 rounded-xl border border-border bg-surface-muted p-4 text-sm">
                <p className="font-medium text-foreground">What changes on this lead</p>
                <ul className="grid list-disc gap-1.5 pl-5 text-fg-2">
                  {wrong ? <li>
                    {wrong.length > 1 ? 'References' : 'Reference'} {wrong.map((r, i) => (
                      <span key={`${r.kind}${r.value}`}>
                        {i ? ' and ' : ''}
                        <code className="font-semibold break-all text-foreground">{r.value}</code>
                      </span>
                    ))}{' '}
                    {wrong.length > 1 ? 'are' : 'is'} removed.
                  </li> : null}
                  <li>The bank status and its history are cleared.</li>
                  {p.payouts.length ? (
                    p.payouts.map((x) => (
                      <li key={x.id}>
                        {x.kind === 'REFERRAL' ? 'Unpaid team share' : 'Unpaid payout'} of {x.person ?? 'the Advisor'} is cancelled.
                      </li>
                    ))
                  ) : (
                    <li>There is no payout to cancel.</li>
                  )}
                </ul>
              </div>

              <Field label="Right lead (optional)" htmlFor="correct-match-to" hint="KBS Lead ID, if you know it. It gets the bank status and any payout. Left empty, the reference can be added to its lead later.">
                <Input id="correct-match-to" value={toLead} disabled={busy} maxLength={40} autoComplete="off" placeholder="KBS-L-…" onChange={(e) => setToLead(e.target.value)} />
              </Field>
              <div aria-live="polite" className="empty:hidden">
                {wanted && !checked && !msg ? <p className="text-sm text-muted-foreground">Checking {wanted}…</p> : null}
                {checked && p.targetProblem ? (
                  <Callout tone="warning" icon={TriangleAlert}>
                    {p.targetProblem}
                  </Callout>
                ) : null}
                {target ? (
                  <p className="text-sm text-fg-2">
                    The match moves to <strong className="font-semibold text-foreground">{target.customer}</strong>
                    {target.advisor ? `, a lead of ${target.advisor}` : ''}.
                  </p>
                ) : null}
              </div>

              <Field label="Reason (required)" htmlFor="correct-match-reason">
                <Input id="correct-match-reason" required minLength={5} maxLength={500} disabled={busy} value={reason} placeholder="How do you know the match is wrong?" onChange={(e) => setReason(e.target.value)} />
              </Field>
            </>
          ) : null}

          {msg ? (
            <Callout tone="danger" icon={TriangleAlert} role="alert">
              {msg}
            </Callout>
          ) : null}

          <div className="flex flex-wrap justify-end gap-2 border-t border-border-subtle pt-4">
            <Button type="button" variant="outline" disabled={busy} onClick={() => dialog.current?.close()}>
              {p?.blocked ? 'Close' : 'Cancel'}
            </Button>
            {p?.blocked ? null : (
              <Button type="submit" variant="destructive" disabled={busy || !ready}>
                {wanted ? (busy ? 'Moving…' : 'Move match') : busy ? 'Removing…' : 'Remove match'}
              </Button>
            )}
          </div>
        </form>
      </dialog>
    </>
  );
}
