'use client';

import { formatDateTime, formatInr } from '@kbs/shared';
import { Check, Clock, Inbox, Minus, X, type LucideIcon } from 'lucide-react';
import Link from 'next/link';

import { columnHelper, DataTable } from '@/components/data-table';
import { PayoutStateBadge } from '@/components/status';
import { Badge } from '@/components/ui/badge';
import { Avatar, EmptyState, humanize } from '@/components/ui/kit';
import { cn } from '@/lib/utils';

export interface PayoutRequestRow {
  id: string;
  publicRef: string;
  state: string;
  advisor: { id: string; fullName: string };
  itemCount: number;
  /** Set by Admin's approval (rate-free payouts); null before. */
  totalAmountInr: number | null;
  submittedAt: string;
  approvals: { role: string; decision: string; at: string }[];
  outstanding: string[];
  payment: { state: string; paidAt: string; amountInr: number } | null;
  holdReason: string | null;
  paidAt: string | null;
  correctionPending: boolean;
}

const STEP: Record<
  'approved' | 'rejected' | 'pending' | 'none',
  { icon: LucideIcon; cls: string; text: string }
> = {
  approved: { icon: Check, cls: 'bg-teal-500 text-white', text: 'approved' },
  rejected: { icon: X, cls: 'bg-rose-500 text-white', text: 'rejected' },
  pending: {
    icon: Clock,
    cls: 'bg-amber-50 text-amber-600 ring-1 ring-inset ring-amber-300',
    text: 'pending',
  },
  none: { icon: Minus, cls: 'bg-muted text-fg-3', text: '—' },
};

/** Two-step approval trail (Manager → Admin) built from the row's approval records; text is always rendered. */
function ApprovalSteps({ row }: { row: PayoutRequestRow }) {
  const steps = (['MANAGER', 'ADMIN'] as const).map((role) => {
    const a = row.approvals.find((x) => x.role === role);
    const status: keyof typeof STEP = a
      ? a.decision === 'APPROVED'
        ? 'approved'
        : 'rejected'
      : row.outstanding.includes(role)
        ? 'pending'
        : 'none';
    return { role, status };
  });
  return (
    <ol className="flex items-center gap-1.5" aria-label="Approvals">
      {steps.map(({ role, status }, i) => {
        const s = STEP[status];
        return (
          <li key={role} className="flex items-center gap-1.5">
            {i > 0 ? (
              <span
                className={cn(
                  'h-px w-3 sm:w-4',
                  steps[0].status === 'approved' ? 'bg-teal-300' : 'bg-surface-strong',
                )}
                aria-hidden="true"
              />
            ) : null}
            <span
              className={cn(
                'inline-flex size-5 shrink-0 items-center justify-center rounded-full',
                s.cls,
              )}
              aria-hidden="true"
            >
              <s.icon className="size-3" strokeWidth={3} />
            </span>
            <span className="leading-tight">
              <span className="block text-xs font-medium text-foreground">{humanize(role)}</span>
              <span className="block text-2xs text-muted-foreground">{s.text}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const c = columnHelper<PayoutRequestRow>();

/** F-603/F-604 → F-813 — payout requests with outstanding approvals; "awaiting me" shows the viewer's own queue. */
export function PayoutRequestsTable({
  rows,
  basePath,
  mode,
}: {
  rows: PayoutRequestRow[];
  basePath: string;
  mode: 'approvals' | 'accounts';
}) {
  const columns = c.columns([
    c.accessor('publicRef', {
      header: 'Request',
      cell: ({ row }) => (
        <>
          <Link className="font-mono text-xs font-semibold" href={`${basePath}/${row.original.id}`}>
            {row.original.publicRef}
          </Link>
          <div className="mt-0.5 text-2xs text-muted-foreground">
            {row.original.itemCount} card event{row.original.itemCount === 1 ? '' : 's'}
          </div>
        </>
      ),
    }),
    c.accessor((r) => r.advisor.fullName, {
      id: 'advisor',
      header: 'Advisor',
      cell: ({ row }) => (
        <div className="flex items-center gap-2.5">
          <Avatar name={row.original.advisor.fullName} size="sm" />
          <span className="font-medium text-foreground">{row.original.advisor.fullName}</span>
        </div>
      ),
    }),
    c.accessor('totalAmountInr', {
      header: 'Amount',
      cell: ({ getValue }) => {
        const v = getValue();
        return v == null ? (
          <span className="text-xs text-fg-3">Set by Admin</span>
        ) : (
          <span className="text-[15px] font-semibold whitespace-nowrap text-foreground tabular-nums">
            {formatInr(v)}
          </span>
        );
      },
    }),
    c.accessor('state', {
      header: 'State',
      cell: ({ getValue }) => <PayoutStateBadge state={getValue()} />,
    }),
    mode === 'accounts'
      ? c.display({
          id: 'payment',
          header: 'Payment',
          meta: { cellClassName: 'text-xs' },
          cell: ({ row }) => {
            const x = row.original;
            return (
              <>
                {x.payment ? (
                  <span className="text-fg-2">
                    {humanize(x.payment.state)} ·{' '}
                    <span className="tabular-nums">{formatInr(x.payment.amountInr)}</span>
                  </span>
                ) : x.state === 'APPROVED' ? (
                  <span className="text-muted-foreground">Not yet recorded</span>
                ) : (
                  '—'
                )}
                {x.correctionPending ? (
                  <Badge variant="warning" className="ml-1">
                    correction awaiting Admin
                  </Badge>
                ) : null}
                {x.holdReason ? (
                  <div className="text-destructive mt-1 whitespace-normal">{x.holdReason}</div>
                ) : null}
              </>
            );
          },
        })
      : c.display({
          id: 'approvals',
          header: 'Approvals',
          meta: { cellClassName: 'text-xs', wide: true },
          cell: ({ row }) => {
            const x = row.original;
            return (
              <>
                <ApprovalSteps row={x} />
                {x.payment ? (
                  <div className="mt-1.5 text-2xs text-muted-foreground">
                    Payment {humanize(x.payment.state).toLowerCase()}
                  </div>
                ) : null}
                {x.correctionPending ? (
                  <Badge variant="warning" className="mt-1.5">
                    correction awaiting Admin
                  </Badge>
                ) : null}
              </>
            );
          },
        }),
    c.accessor('submittedAt', {
      header: 'Submitted',
      sortFn: 'datetime',
      meta: { cellClassName: 'text-xs whitespace-nowrap text-fg-2' },
      cell: ({ getValue }) => formatDateTime(getValue()),
    }),
  ]);
  return (
    <DataTable
      variant="panel"
      columns={columns}
      data={rows}
      getRowId={(r) => r.id}
      pagedOnServer
      empty={
        <EmptyState
          icon={Inbox}
          className="m-3"
          title="No requests."
          description="Nothing matches this queue right now."
        />
      }
    />
  );
}
