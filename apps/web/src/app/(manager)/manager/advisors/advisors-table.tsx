'use client';

import { AWAITING_BANK_UPDATE, formatDate } from '@kbs/shared';
import { Users } from 'lucide-react';
import Link from 'next/link';

import { columnHelper, DataTable } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Avatar, EmptyState, humanize, Meter, StatusDot } from '@/components/ui/kit';
import { type AdvisorTeamResponse, inr, REPORTING_LABEL } from '@/lib/advisor-team';

type Row = AdvisorTeamResponse['rows'][number];

const c = columnHelper<Row>();

/**
 * F-315 → F-813: Manager's Advisors — leads, real bank results and payout position (REQ-15 §15.1).
 * Evidence per person — no ranking or score (REQ-15 §15.3).
 */
export function AdvisorsTable({ rows, qs }: { rows: Row[]; qs: string }) {
  const detail = (id: string) => `/manager/advisors/${id}${qs ? `?${qs}` : ''}`;
  const columns = c.columns([
    c.accessor((r) => r.user.fullName, {
      id: 'advisor',
      header: 'Advisor',
      cell: ({ row }) => {
        const r = row.original;
        return (
          <div className="flex items-center gap-2.5">
            <Avatar name={r.user.fullName || r.user.publicRef} size="sm" />
            <div className="min-w-0">
              <Link className="font-medium" href={detail(r.user.id)}>
                {r.user.fullName || '(onboarding)'}
              </Link>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-2xs text-muted-foreground">
                <StatusDot tone={r.user.status === 'ACTIVE' ? 'emerald' : 'slate'}>{humanize(r.user.status)}</StatusDot>
                {r.user.publicRef}
              </div>
              <div className="mt-0.5 text-2xs text-muted-foreground">
                {r.reporting ? (
                  <>
                    {REPORTING_LABEL[r.reporting.source] ?? r.reporting.source} {r.reporting.agentCode ?? ''} since {formatDate(r.reporting.since)}
                    <br />
                    Reports to {r.reporting.parent.fullName}
                  </>
                ) : (
                  'No active reporting line'
                )}
              </div>
            </div>
          </div>
        );
      },
    }),
    c.accessor((r) => r.leads.created.value, {
      id: 'leads',
      header: 'Leads (KBS)',
      meta: { wide: true },
            cell: ({ row }) => {
        const r = row.original;
        return (
          <>
            <div className="text-foreground">
              <span className="text-base font-semibold tabular-nums">{r.leads.created.value}</span> created
            </div>
            <Meter
              value={r.leads.misMatched.value}
              max={r.leads.created.value}
              tone="indigo"
              className="my-1.5 h-1.5 w-full min-w-28 @min-[701px]:w-32"
              label={`${r.leads.misMatched.value} of ${r.leads.created.value} with a bank status`}
            />
            <div className="text-xs text-muted-foreground tabular-nums">
              {r.leads.misMatched.value} with a bank status, {r.leads.awaitingMis.value} awaiting
            </div>
          </>
        );
      },
    }),
    c.display({
      id: 'activation',
      header: 'Bank activation',
      meta: { wide: true },
      cell: ({ row }) => (
        <ul className="grid gap-1 text-xs">
          {row.original.activation.buckets.slice(0, 4).map((b) => (
            <li key={b.value} className="flex items-baseline justify-between gap-3">
              <span
                className={
                  b.value === AWAITING_BANK_UPDATE || b.value === 'Not reported'
                    ? 'text-muted-foreground'
                    : 'min-w-0 break-words text-fg-2'
                }
              >
                {b.value}
              </span>
              <span className="font-medium text-foreground tabular-nums">{b.count}</span>
            </li>
          ))}
          {row.original.activation.buckets.length === 0 ? <li className="text-fg-3">No leads</li> : null}
        </ul>
      ),
    }),
    c.display({
      id: 'payout',
      header: 'Payout ledger',
      meta: { cellClassName: 'text-xs whitespace-nowrap', wide: true },
      cell: ({ row }) => (
        <dl className="grid grid-cols-[auto_auto_auto] justify-start gap-x-3 gap-y-0.5 tabular-nums">
          {(
            [
              ['Eligible', row.original.payouts.eligible],
              ['Approved, unpaid', row.original.payouts.approvedUnpaid],
              ['Paid', row.original.payouts.paid],
            ] as const
          ).map(([label, m]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-fg-2">{m.value}</dd>
              <dd className="font-medium text-foreground">{inr(m.amountInr)}</dd>
            </div>
          ))}
        </dl>
      ),
    }),
    c.accessor('awaitingManagerApproval', {
      header: 'Approvals',
      cell: ({ getValue }) =>
        getValue() ? (
          <Button asChild size="sm" variant="outline">
            <Link href="/manager/payouts/requests?awaitingMe=true">{getValue()} awaiting Manager</Link>
          </Button>
        ) : (
          <span className="text-xs text-fg-3">None pending</span>
        ),
    }),
  ]);
  return (
    <DataTable
      variant="panel"
      columns={columns}
      data={rows}
      getRowId={(r) => r.user.id}
      empty={
        <EmptyState className="m-3" icon={Users} title="No Advisors report to you yet" description="Advisors join your team when they apply one of your Agent Codes." />
      }
    />
  );
}
