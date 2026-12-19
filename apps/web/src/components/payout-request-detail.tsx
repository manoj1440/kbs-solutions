import { formatDateTime, formatInr } from '@kbs/shared';
import {
  Ban,
  Banknote,
  Check,
  Circle,
  Clock,
  CreditCard,
  PauseCircle,
  UserCheck,
  Wallet,
  X,
  type LucideIcon,
} from 'lucide-react';

import { PayeeReveal, PaymentActions } from '@/components/payment-actions';
import { RequestActions } from '@/components/payout-request-actions';
import {
  type PaymentEntry,
  PaymentHistoryTable,
  type RequestItem,
  RequestItemsTable,
} from '@/components/payout-request-tables';
import { PayoutStateBadge } from '@/components/status';
import { Badge } from '@/components/ui/badge';
import {
  Avatar,
  Callout,
  DetailHeader,
  IconTile,
  KeyValueGrid,
  SectionCard,
} from '@/components/ui/kit';
import { apiFetch } from '@/lib/api';
import { PAYMENT_STATE } from '@/lib/payment-states';
import { cn } from '@/lib/utils';

interface Approval {
  by: { id: string; fullName: string; role: string };
  decision: string;
  reason: string | null;
  at: string;
}
export interface PayoutRequestDto {
  id: string;
  publicRef: string;
  state: string;
  advisor: { id: string; fullName: string };
  managerApprover: { id: string; fullName: string } | null;
  /** false = requested by a Manager for themselves: the Admin alone approves (F-823, F-825). */
  managerStepRequired?: boolean;
  itemCount: number;
  totalAmountInr: number | null;
  submittedAt: string;
  cancelledAt: string | null;
  cancelReason: string | null;
  approvals: {
    manager: Approval | null;
    admin: Approval | null;
    outstanding: string[];
    order: string;
  };
  me: { role: 'MANAGER' | 'ADMIN' | null; canApprove: boolean; canCancel: boolean };
  items: RequestItem[];
  receipt: {
    state: string;
    paidAt: string;
    amountInr: number;
    transferReferenceMasked: string | null;
    method: string | null;
  } | null;
  payment: PaymentEntry | null;
  pendingCorrection: PaymentEntry | null;
  paymentHistory: PaymentEntry[];
  paidAt: string | null;
  hold: { reason: string; at: string | null; byUserId: string | null } | null;
  payee: {
    accountHolderName: string | null;
    bankName: string | null;
    ifsc: string | null;
    accountMasked: string | null;
    verified: boolean;
    canReveal: boolean;
  } | null;
  payments: {
    proofRequired: boolean;
    canRecord: boolean;
    canAttachProof: boolean;
    canCorrect: boolean;
    canDecideCorrection: boolean;
    canFlag: boolean;
    canResolve: boolean;
  };
}
export type { PaymentEntry } from '@/components/payout-request-tables';

/** F-604 approval detail: itemised cards with bank evidence, rule/rate version, prior requests and warnings; two approval rows. */
export async function PayoutRequestDetail({
  id,
  backHref,
  leadBase,
}: {
  id: string;
  backHref: string;
  leadBase?: string;
}) {
  const r = (await apiFetch<PayoutRequestDto>(`/payouts/requests/${id}`)).data;
  const pending = r.state === 'PENDING_APPROVALS';
  return (
    <div className="grid gap-6">
      <DetailHeader
        back={{ href: backHref, label: 'Requests' }}
        visual={<IconTile icon={Wallet} tone="teal" size="lg" className="hidden sm:inline-flex" />}
        title={
          <span className="tabular-nums">
            {r.totalAmountInr == null
              ? `${r.itemCount} activated card${r.itemCount === 1 ? '' : 's'}`
              : formatInr(r.totalAmountInr)}
          </span>
        }
        meta={
          <>
            <span className="rounded-md bg-muted px-2 py-0.5 font-mono text-2xs font-semibold text-fg-2">
              {r.publicRef}
            </span>
            <PayoutStateBadge state={r.state} />
            <span>{r.itemCount} card event{r.itemCount === 1 ? '' : 's'}</span>
          </>
        }
        subtitle={
          <>
            Submitted {formatDateTime(r.submittedAt)} by {r.advisor.fullName} ·{' '}
            {r.managerStepRequired === false
              ? "a Manager's own request — the Admin approves and sets the amount"
              : `Manager approver ${r.managerApprover?.fullName ?? '—'} · ${r.approvals.order === 'MANAGER_FIRST' ? 'Manager approves first, then Admin' : 'either approver first'}`}
          </>
        }
      >
        <Journey r={r} />
      </DetailHeader>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <SectionCard
          icon={UserCheck}
          tone="violet"
          title="Approvals"
          description={
            r.managerStepRequired === false
              ? 'Requested by a Manager for themselves (own cards or team shares): there is no Manager step, the Admin approves. Nobody approves their own request.'
              : 'Both the assigned Manager and the Admin must approve. One person never holds both.'
          }
        >
          <ol className="grid gap-0">
            {r.managerStepRequired === false ? null : (
              <ApprovalRow
                label={`Manager (${r.managerApprover?.fullName ?? '—'})`}
                a={r.approvals.manager}
                pending={pending}
              />
            )}
            <ApprovalRow label="Admin" a={r.approvals.admin} pending={pending} last />
          </ol>
          <div className="mt-4 grid gap-2 empty:hidden">
            {r.state === 'CANCELLED' ? (
              <Callout tone="neutral" icon={Ban}>
                Cancelled {r.cancelledAt ? formatDateTime(r.cancelledAt) : ''}: {r.cancelReason}
              </Callout>
            ) : null}
            {r.payment ? (
              <Callout
                tone={PAYMENT_STATE[r.payment.state]?.tone === 'success' ? 'success' : 'info'}
                icon={Banknote}
              >
                Payment {PAYMENT_STATE[r.payment.state]?.label ?? r.payment.state.toLowerCase()} ·{' '}
                <span className="tabular-nums">{formatInr(r.payment.amountInr)}</span> · ref{' '}
                <code>{r.payment.transferReference}</code> · {formatDateTime(r.payment.paidAt)}
              </Callout>
            ) : r.state === 'APPROVED' ? (
              <Callout tone="info" icon={Clock}>
                {r.managerStepRequired === false ? 'Approved' : 'Both approved'} — awaiting Accounts payment.
              </Callout>
            ) : null}
          </div>
        </SectionCard>
        {r.state === 'PENDING_APPROVALS' || r.me.canCancel ? (
          <RequestActions request={r} />
        ) : (
          <PaymentActions request={r} />
        )}
      </div>
      {r.state === 'PENDING_APPROVALS' || r.me.canCancel ? <PaymentActions request={r} /> : null}
      <PaymentTrace r={r} />
      <SectionCard
        icon={CreditCard}
        tone="indigo"
        title="Itemised card events"
        description="What the bank reported, the rule/rate version in force at eligibility, and any earlier requests for the same lead."
        flush
      >
        <RequestItemsTable rows={r.items} leadBase={leadBase} />
      </SectionCard>
    </div>
  );
}

type StepState = 'done' | 'rejected' | 'current' | 'upcoming';
const STEP_CLS: Record<StepState, string> = {
  done: 'bg-teal-500 text-white ring-teal-500',
  rejected: 'bg-rose-500 text-white ring-rose-500',
  current: 'bg-card text-amber-600 ring-amber-400',
  upcoming: 'bg-card text-fg-3 ring-border',
};
const STEP_ICON: Record<StepState, LucideIcon> = {
  done: Check,
  rejected: X,
  current: Clock,
  upcoming: Circle,
};

/** Request journey from existing fields only: submitted → Manager → Admin → payment recorded → paid. Approval is not payment. */
function Journey({ r }: { r: PayoutRequestDto }) {
  const approval = (a: Approval | null): [StepState, string] =>
    a
      ? [
          a.decision === 'APPROVED' ? 'done' : 'rejected',
          `${a.decision.toLowerCase()} · ${a.by.fullName}`,
        ]
      : r.state === 'PENDING_APPROVALS'
        ? ['current', 'pending']
        : ['upcoming', '—'];
  const ownRequest = r.managerStepRequired === false; // F-823: a Manager's own request — Admin approval only
  const bothApproved =
    (ownRequest || r.approvals.manager?.decision === 'APPROVED') && r.approvals.admin?.decision === 'APPROVED';
  const steps: { title: string; state: StepState; detail: string; at?: string | null }[] = [
    { title: 'Submitted', state: 'done', detail: r.advisor.fullName, at: r.submittedAt },
    ...(ownRequest
      ? []
      : [
          {
            title: 'Manager approval',
            state: approval(r.approvals.manager)[0],
            detail: approval(r.approvals.manager)[1],
            at: r.approvals.manager?.at,
          },
        ]),
    {
      title: 'Admin approval',
      state: approval(r.approvals.admin)[0],
      detail: approval(r.approvals.admin)[1],
      at: r.approvals.admin?.at,
    },
    {
      title: 'Payment recorded',
      state: r.payment ? 'done' : bothApproved && r.state !== 'CANCELLED' ? 'current' : 'upcoming',
      detail: r.payment
        ? (PAYMENT_STATE[r.payment.state]?.label ?? r.payment.state.toLowerCase())
        : bothApproved
          ? 'awaiting Accounts'
          : '—',
      at: r.payment?.recordedAt,
    },
    {
      title: 'Paid',
      state: r.state === 'PAID' ? 'done' : 'upcoming',
      detail: r.state === 'PAID' ? 'confirmed transfer' : '—',
      at: r.paidAt,
    },
  ];
  return (
    <ol
      aria-label="Request progress"
      className="grid gap-3 rounded-2xl border border-border bg-card p-4 shadow-card sm:grid-cols-5 sm:gap-0 sm:p-5"
    >
      {steps.map((s, i) => {
        const Icon = STEP_ICON[s.state];
        return (
          <li
            key={s.title}
            className="relative flex items-start gap-3 sm:flex-col sm:items-center sm:gap-2 sm:text-center"
          >
            {i > 0 ? (
              <span
                aria-hidden="true"
                className={cn(
                  'absolute top-3.5 right-1/2 hidden h-0.5 w-full -translate-x-3.5 sm:block',
                  steps[i - 1].state === 'done' ? 'bg-teal-300' : 'bg-surface-strong',
                )}
              />
            ) : null}
            <span
              className={cn(
                'relative z-10 inline-flex size-7 shrink-0 items-center justify-center rounded-full ring-2',
                STEP_CLS[s.state],
              )}
              aria-hidden="true"
            >
              <Icon className="size-3.5" strokeWidth={3} />
            </span>
            <div className="min-w-0 sm:px-2">
              <div className="text-ui font-semibold text-foreground">{s.title}</div>
              <div className="text-xs text-fg-2">{s.detail}</div>
              {s.at ? <div className="text-2xs text-fg-3">{formatDateTime(s.at)}</div> : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function ApprovalRow({
  label,
  a,
  pending,
  last,
}: {
  label: string;
  a: Approval | null;
  pending: boolean;
  last?: boolean;
}) {
  const state: StepState = a
    ? a.decision === 'APPROVED'
      ? 'done'
      : 'rejected'
    : pending
      ? 'current'
      : 'upcoming';
  const Icon = STEP_ICON[state];
  return (
    <li className="relative flex gap-3 pb-4 last:pb-0">
      {!last ? (
        <span
          aria-hidden="true"
          className="absolute top-8 bottom-0 left-[13px] w-0.5 bg-surface-strong"
        />
      ) : null}
      <span
        className={cn(
          'relative inline-flex size-7 shrink-0 items-center justify-center rounded-full ring-2',
          STEP_CLS[state],
        )}
        aria-hidden="true"
      >
        <Icon className="size-3.5" strokeWidth={3} />
      </span>
      <div className="min-w-0 flex-1 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-foreground">{label}</span>
          {a ? (
            <Badge variant={a.decision === 'APPROVED' ? 'success' : 'destructive'}>
              {a.decision.toLowerCase()}
            </Badge>
          ) : (
            <Badge variant={pending ? 'warning' : 'unknown'}>{pending ? 'pending' : '—'}</Badge>
          )}
        </div>
        {a ? (
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <Avatar name={a.by.fullName} size="sm" className="size-5 text-[8px]" />
            {a.by.fullName} · {formatDateTime(a.at)}
            {a.reason ? ` · ${a.reason}` : ''}
          </div>
        ) : null}
      </div>
    </li>
  );
}

/** F-605 payment trace: payee (Accounts/Admin), hold, and every payment entry incl. superseded ones (REQ-18 §18.3). */
function PaymentTrace({ r }: { r: PayoutRequestDto }) {
  const show =
    r.payee ||
    r.hold ||
    r.paymentHistory.length > 0 ||
    ['APPROVED', 'ON_HOLD', 'PAYMENT_RECORDED_PENDING_PROOF', 'PAID'].includes(r.state);
  if (!show) return null;
  return (
    <SectionCard
      icon={Banknote}
      tone="emerald"
      title="Payment"
      description={
        r.state === 'PAID'
          ? `Paid ${r.paidAt ? formatDateTime(r.paidAt) : ''} — every card event in this request is Paid for this event.`
          : r.state === 'APPROVED'
            ? `${r.managerStepRequired === false ? 'Approved' : 'Both approved'} — awaiting Accounts payment.`
            : 'Recorded transfers made outside KBS. Earlier entries are kept when corrected.'
      }
    >
      <div className="grid gap-5">
        {r.hold ? (
          <Callout role="alert" tone="danger" icon={PauseCircle}>
            <span className="font-medium">On hold for Admin review:</span> {r.hold.reason}
            {r.hold.at ? <span className="opacity-75"> · {formatDateTime(r.hold.at)}</span> : null}
          </Callout>
        ) : null}
        {r.payee ? (
          <KeyValueGrid
            cols={3}
            className="rounded-xl border border-border bg-surface-muted p-4"
            items={[
              [
                'Payee',
                <span key="p" className="inline-flex flex-wrap items-center gap-1.5">
                  {r.payee.accountHolderName ?? '—'}{' '}
                  {r.payee.verified ? (
                    <Badge variant="success">verified at onboarding</Badge>
                  ) : (
                    <Badge variant="warning">not verified</Badge>
                  )}
                </span>,
              ],
              [
                'Bank · IFSC',
                <span key="b">
                  {r.payee.bankName ?? '—'} · <code>{r.payee.ifsc ?? '—'}</code>
                </span>,
              ],
              [
                'Account',
                <span key="a" className="inline-flex flex-wrap items-center gap-2">
                  <code>{r.payee.accountMasked ?? 'not on file'}</code>
                  {r.payee.canReveal && r.payee.accountMasked ? (
                    <PayeeReveal requestId={r.id} />
                  ) : null}
                </span>,
              ],
            ]}
          />
        ) : null}
        {r.paymentHistory.length ? (
          <div className="-mx-5 border-t border-border-subtle sm:-mx-6">
            <PaymentHistoryTable rows={r.paymentHistory} />
          </div>
        ) : r.receipt ? (
          <p className="text-sm">
            <span className="font-semibold tabular-nums">{formatInr(r.receipt.amountInr)}</span> ·
            ref {r.receipt.transferReferenceMasked} · {formatDateTime(r.receipt.paidAt)}
          </p>
        ) : null}
      </div>
    </SectionCard>
  );
}
