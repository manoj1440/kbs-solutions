'use client';

import { formatDateTime, formatInr } from '@kbs/shared';
import { ListChecks } from 'lucide-react';
import Link from 'next/link';

import { columnHelper, DataTable } from '@/components/data-table';
import { PayoutStateBadge } from '@/components/status';
import { Avatar, BankMark, EmptyState } from '@/components/ui/kit';

export interface EntitlementDto {
  id: string;
  state: string;
  amountInr: number;
  eligibleAt: string;
  triggerField: string;
  triggerFieldValue: string;
  rule: { id: string; name: string; version: number } | null;
  lead: { id: string; publicRef: string; customerFullName: string };
  /** F-824: REFERRAL = a share on a lead of `sourceAdvisor`, an Advisor who joined with the code of the payee (an Advisor or a Manager) */
  kind?: string;
  sourceAdvisor?: { id: string; fullName: string } | null;

  advisor: { id: string; fullName: string };
  bank: { code: string; displayName: string };
  card: string;
  /** `batchRef` is null for everyone but the Admin (F-826). */
  evidence: { batchRef: string | null; uploadedAt: string };
  reviewReason: string | null;
  currentRequestId: string | null;
  createdAt: string;
}

const c = columnHelper<EntitlementDto>();

/** F-602 → F-813 entitlement table: exact bank value and rule version; the MIS batch behind it only in the Admin panel (F-826). */
export function EntitlementsTable({ rows, leadBase }: { rows: EntitlementDto[]; leadBase: string }) {
  const showMis = leadBase.startsWith('/admin');
  const columns = c.columns([
    c.accessor('state', {
      header: 'State',
      cell: ({ row }) => (
        <>
          <PayoutStateBadge state={row.original.state} />
          {row.original.reviewReason ? <div className="mt-1 max-w-56 text-2xs whitespace-normal text-muted-foreground">{row.original.reviewReason}</div> : null}
        </>
      ),
    }),
    c.accessor((r) => r.lead.publicRef, {
      id: 'lead',
      header: 'Lead',
      meta: { cellClassName: 'whitespace-nowrap' },
      cell: ({ row }) => (
        <>
          <Link className="font-mono text-xs font-semibold" href={`${leadBase}/${row.original.lead.id}`}>
            {row.original.lead.publicRef}
          </Link>
          <div className="text-2xs text-muted-foreground">{row.original.lead.customerFullName}</div>
          {row.original.kind === 'REFERRAL' ? <div className="max-w-40 text-2xs whitespace-normal font-medium text-fg-2">Referral share · lead of {row.original.sourceAdvisor?.fullName ?? 'a team Advisor'}</div> : null}
        </>
      ),
    }),
    c.accessor((r) => r.advisor.fullName, {
      id: 'advisor',
      header: 'Paid to',
      cell: ({ row }) => (
        <div className="flex items-center gap-2">
          <Avatar name={row.original.advisor.fullName} size="sm" />
          <span className="text-foreground @min-[701px]:whitespace-nowrap">{row.original.advisor.fullName}</span>
        </div>
      ),
    }),
    c.display({
      id: 'bankCard',
      header: 'Card',
      meta: { cellClassName: 'text-xs @min-[701px]:whitespace-nowrap' },
      cell: ({ row }) => (
        <div className="flex items-center gap-2">
          <BankMark code={row.original.bank.code} size="sm" />
          <div className="min-w-0">
            {/* 'KBS' is the hidden internal bank: the card name stands alone */}
            {row.original.bank.code === 'KBS' ? null : <div className="text-2xs text-muted-foreground">{row.original.bank.displayName}</div>}
            <div className="font-medium text-foreground">{row.original.card}</div>
          </div>
        </div>
      ),
    }),
    c.accessor('triggerFieldValue', {
      header: 'Bank value (exact)',
      meta: { cellClassName: 'text-xs' },
      cell: ({ row }) => (
        <>
          <div className="font-medium whitespace-nowrap text-foreground">“{row.original.triggerFieldValue}”</div>
          <div className="text-2xs text-muted-foreground">{showMis ? row.original.triggerField : 'Card activation'}</div>
        </>
      ),
    }),
    c.accessor('amountInr', {
      header: 'Amount',
            // rate-free payouts: the amount lives on the request (set by Admin)
            cell: ({ getValue }) => (getValue() ? <span className="font-semibold whitespace-nowrap text-foreground">{formatInr(getValue())}</span> : <span className="text-xs text-fg-3">Set by Admin</span>),
    }),
    c.accessor('eligibleAt', {
      header: 'Eligible at',
      sortFn: 'datetime',
      meta: { cellClassName: 'min-w-24 text-xs text-fg-2 tabular-nums @min-[701px]:whitespace-normal' },
      cell: ({ getValue }) => formatDateTime(getValue()),
    }),
    ...(showMis
      ? [
    c.accessor((r) => r.evidence.uploadedAt, {
      id: 'evidence',
      header: 'Evidence',
      meta: { cellClassName: 'text-xs text-fg-2' },
      cell: ({ row }) => (
        <>
          <div className="whitespace-nowrap">{row.original.evidence.batchRef}</div>
          <div className="text-2xs whitespace-nowrap text-muted-foreground tabular-nums">{formatDateTime(row.original.evidence.uploadedAt)}</div>
        </>
      ),
    }),
        ]
      : []),
  ]);
  return (
    <DataTable
      variant="panel"
      columns={columns}
      data={rows}
      getRowId={(r) => r.id}
      pagedOnServer
      empty={
        <EmptyState icon={ListChecks} className="m-3" title="No entitlements." description="Entitlements appear once the bank reports a value an approved payout rule asks for." />
      }
    />
  );
}
