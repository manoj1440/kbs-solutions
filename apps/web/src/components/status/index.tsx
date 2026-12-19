import type { Provenance, StatusField, StatusKind, StatusTone } from '@kbs/shared';
import { AWAITING_BANK_UPDATE, formatDateTime, payoutStateLabel, payoutStateTone, PROVENANCE_LABEL, statusTone } from '@kbs/shared';

import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

/**
 * F-803: status + provenance components. Text is always rendered; tone only groups visually (REQ-20 §20.2).
 * Stage, Decision, Activation and Payout state are deliberately separate components (REQ-14 §14.3).
 */

/** Tone → dot colour (F-821: the bank's words stay in ink with a toned dot, so a status never reads as a link). */
const TONE_DOT: Record<StatusTone, string> = {
  success: 'bg-success',
  destructive: 'bg-destructive',
  warning: 'bg-warning',
  info: 'bg-info',
  unknown: 'bg-fg-3',
  secondary: 'bg-fg-3',
};

/** A value the bank sent, in the bank's own words: ink text after a toned dot. "Awaiting…" is not a bank value, so it stays quiet. */
export function BankValue({ tone, title, children }: { tone: StatusTone; title?: string; children: string }) {
  const quiet = children === AWAITING_BANK_UPDATE || children === 'Not reported';
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1.5 text-xs">
      {quiet ? null : <span className={cn('size-1.5 shrink-0 rounded-full', TONE_DOT[tone])} aria-hidden="true" />}
      <span title={title ?? children} className={cn('min-w-0 truncate', quiet ? 'text-muted-foreground' : 'font-semibold text-foreground')}>
        {children}
      </span>
    </span>
  );
}

function StatusBadge({ kind, field, label }: { kind: StatusKind; field: StatusField; label?: string }) {
  return (
    <span className="inline-flex min-w-0 max-w-full items-baseline gap-1.5">
      {label ? <span className="shrink-0 text-2xs font-medium text-muted-foreground">{label}:</span> : null}
      <BankValue tone={statusTone(kind, field)} title={field.raw ?? undefined}>
        {field.display}
      </BankValue>
    </span>
  );
}

export const StageBadge = (p: { field: StatusField; label?: string | null }) => <StatusBadge kind="stage" label={p.label === null ? undefined : (p.label ?? 'Stage')} field={p.field} />;
export const DecisionBadge = (p: { field: StatusField; label?: string | null }) => <StatusBadge kind="decision" label={p.label === null ? undefined : (p.label ?? 'Decision')} field={p.field} />;
export const ActivationBadge = (p: { field: StatusField; label?: string | null }) => <StatusBadge kind="activation" label={p.label === null ? undefined : (p.label ?? 'Activation')} field={p.field} />;

const PROVENANCE_CLASS: Record<Provenance, string> = {
  BANK_MIS: 'bg-provenance-bank-mis/10 text-provenance-bank-mis ring-provenance-bank-mis/25',
  KBS_OPERATIONAL: 'bg-provenance-kbs-operational/10 text-provenance-kbs-operational ring-provenance-kbs-operational/25',
  KBS_PAYMENT: 'bg-provenance-kbs-payment/10 text-provenance-kbs-payment ring-provenance-kbs-payment/25',
};

export function ProvenanceChip({ provenance, asOf, batchRef }: { provenance: Provenance; asOf?: string | null; batchRef?: string | null }) {
  return (
    <span className={cn('inline-flex max-w-full flex-wrap items-center gap-x-1 rounded-md px-2 py-0.5 text-2xs font-semibold ring-1 ring-inset', PROVENANCE_CLASS[provenance])}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      {PROVENANCE_LABEL[provenance]}
      {asOf ? <span className="opacity-80">· as of {formatDateTime(asOf)}</span> : null}
      {batchRef ? <span className="opacity-80">· {batchRef}</span> : null}
    </span>
  );
}

export function FreshnessLabel({ lastMatchedAt }: { lastMatchedAt: string | null }) {
  return <span className="text-muted-foreground text-xs">{lastMatchedAt ? `Last bank update: ${formatDateTime(lastMatchedAt)}` : 'No bank update yet'}</span>;
}

export function PayoutStateBadge({ state }: { state: string }) {
  return <Badge variant={payoutStateTone(state)}>{payoutStateLabel(state)}</Badge>;
}
