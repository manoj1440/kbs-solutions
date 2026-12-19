'use client';

import type { LeadStatusRow } from '@kbs/shared';
import { AWAITING_BANK_UPDATE, formatDate, formatDateTime } from '@kbs/shared';
import { ArrowUpRight, ChevronDown, Columns3, LayoutList, ListChecks } from 'lucide-react';
import Link from 'next/link';
import { createContext, useContext, useState } from 'react';

import { columnHelper, type ColumnVisibilityState, DataTable } from '@/components/data-table';
import {
  ActivationBadge,
  DecisionBadge,
  FreshnessLabel,
  ProvenanceChip,
  StageBadge,
} from '@/components/status';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Avatar, EmptyState, KeyValueGrid } from '@/components/ui/kit';

const c = columnHelper<LeadStatusRow>();

// F-814 U6: the layout toggle lives in the filter row, so the table and the button share state here.
const FullTableContext = createContext<[boolean, (fn: (v: boolean) => boolean) => void] | null>(null);

export function LeadsLayoutProvider({ children }: { children: React.ReactNode }) {
  const state = useState(false);
  return <FullTableContext.Provider value={state}>{children}</FullTableContext.Provider>;
}

function useFullTable() {
  const ctx = useContext(FullTableContext);
  const local = useState(false);
  return ctx ?? local;
}

export function LeadsLayoutToggle({ className }: { className?: string }) {
  const [fullTable, setFullTable] = useFullTable();
  return (
    <Button type="button" size="sm" variant="outline" className={className} aria-pressed={fullTable} onClick={() => setFullTable((value) => !value)}>
      {fullTable ? <LayoutList aria-hidden="true" /> : <Columns3 aria-hidden="true" />}
      {fullTable ? 'Overview layout' : 'All columns'}
    </Button>
  );
}

/**
 * F-506 — the REQ-14 §14.2 status table. Stage / Decision / Activation are separate columns with their own badges;
 * the expandable panel shows the remarks preview and raw bank values. There is no "next stage" action (§14.2 row 13).
 * F-813: renders through the common `DataTable` (TanStack v9).
 */
export function LeadsTable({ rows, basePath, showAdvisor = false }: { rows: LeadStatusRow[]; basePath: string; /** F-822: an Advisor column (Manager / Admin lists not already filtered to one Advisor) */ showAdvisor?: boolean }) {
  const [fullTable] = useFullTable();
  const columns = c.columns([
    c.accessor((r) => r.customer.name, {
      id: 'customer',
      header: 'Customer / reference',
      cell: ({ row }) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <Avatar name={row.original.customer.name} size="sm" className="hidden sm:inline-flex" />
          <div className="grid min-w-0 gap-0.5">
            <Link className="truncate font-semibold text-foreground hover:text-primary" href={`${basePath}/${row.original.id}`}>
              {row.original.customer.name}
            </Link>
            <div className="truncate text-2xs text-muted-foreground tabular-nums" title={row.original.kbsRef}>
              {row.original.customer.mobileMasked ?? ''} · <span>{row.original.kbsRef}</span>
            </div>
          </div>
        </div>
      ),
    }),
    c.accessor((r) => r.advisor?.fullName ?? '', {
      id: 'advisor',
      header: 'Advisor',
      cell: ({ row }) =>
        row.original.advisor ? (
          <Link className="block truncate font-medium text-foreground hover:text-primary" href={basePath.startsWith('/manager') ? `/manager/advisors/${row.original.advisor.id}` : `/admin/users/${row.original.advisor.id}`}>
            {row.original.advisor.fullName}
            {row.original.advisor.role === 'MANAGER' ? <span className="ml-1 text-2xs font-normal text-muted-foreground">Manager</span> : null}
          </Link>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    }),
    c.accessor((r) => r.card.name, {
      id: 'bankCard',
      header: 'Card',
      cell: ({ row }) => (
        <div className="grid min-w-0 gap-0.5">
          <div className="truncate font-medium text-foreground">{row.original.card.name}</div>
          {row.original.card.crosswalked && row.original.card.crosswalked.id !== row.original.card.id ? (
            <div className="truncate text-2xs text-muted-foreground">
              Bank: {row.original.card.crosswalked.productCode} {row.original.card.crosswalked.name}
            </div>
          ) : null}
          {!fullTable ? (
            <div className="truncate text-2xs text-muted-foreground tabular-nums">
              {row.original.lastMatchedAt ? `Updated ${formatDateTime(row.original.lastMatchedAt)}` : 'No bank update yet'}
            </div>
          ) : null}
        </div>
      ),
    }),
    c.accessor('kbsRef', {
      header: 'KBS Lead ID',
      cell: ({ getValue }) => <code className="text-xs">{getValue()}</code>,
    }),
    c.accessor('bankApplicationNo', {
      header: 'Bank Application No.',
      cell: ({ row }) =>
        row.original.bankApplicationNo ??
        (row.original.bankReference?.kind === 'APPLICATION_NO' ? (
          <span title="Entered by advisor; not yet confirmed by the bank">
            {row.original.bankReference.value} <Badge variant="warning">unverified</Badge>
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        )),
    }),
    c.accessor('bankApplicationReference', {
      header: 'Bank Application Reference',
      cell: ({ row }) =>
        row.original.bankApplicationReference ??
        (row.original.bankReference?.kind === 'APPLICATION_REFERENCE_NUMBER' ? (
          <span>
            {row.original.bankReference.value} <Badge variant="warning">unverified</Badge>
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        )),
    }),
    c.accessor('leadCreatedAt', {
      header: 'Lead Created',
      sortFn: 'datetime',
      cell: ({ getValue }) => formatDateTime(getValue()),
    }),
    c.accessor((r) => r.bankCreationDate.value ?? '', {
      id: 'bankCreationDate',
      header: 'Bank Creation Date',
      cell: ({ row }) =>
        row.original.bankCreationDate.value ? (
          <span title={`Source column: ${row.original.bankCreationDate.source}`}>
            {formatDate(row.original.bankCreationDate.value)}{' '}
            <span className="text-muted-foreground text-2xs">
              ({row.original.bankCreationDate.source})
            </span>
          </span>
        ) : (
          <span className="text-muted-foreground">
            {row.original.matched ? 'Not reported' : AWAITING_BANK_UPDATE}
          </span>
        ),
    }),
    c.accessor((r) => r.stage.display, {
      id: 'stage',
      header: 'Bank stage',
      cell: ({ row }) => <StageBadge field={row.original.stage} label={null} />,
    }),
    c.accessor((r) => r.decision.display, {
      id: 'decision',
      header: 'Bank decision',
      cell: ({ row }) => <DecisionBadge field={row.original.decision} label={null} />,
    }),
    c.accessor((r) => r.activation.display, {
      id: 'activation',
      header: 'Activation',
      cell: ({ row }) => <ActivationBadge field={row.original.activation} label={null} />,
    }),
    c.accessor((r) => r.remarksPreview ?? '', {
      id: 'remarks',
      header: 'Bank Reason / Remarks',
      cell: ({ row }) => (
        <span className="text-xs">
          {row.original.remarksPreview ?? (
            <span className="text-muted-foreground">
              {row.original.matched ? 'Not reported' : '—'}
            </span>
          )}
        </span>
      ),
    }),
    c.accessor((r) => r.lastMatchedAt ?? '', {
      id: 'lastMatchedAt',
      header: 'Last bank update',
      cell: ({ row }) => <FreshnessLabel lastMatchedAt={row.original.lastMatchedAt} />,
    }),
    c.display({
      id: 'action',
      header: 'Actions',
      meta: { hideLabel: true },
      cell: ({ row }) => (
        <div className="flex items-center justify-start gap-1">
          <Button
            size="icon"
            variant="ghost"
            className="size-7"
            onClick={row.getToggleExpandedHandler()}
            aria-expanded={row.getIsExpanded()}
            aria-controls={`lead-details-${row.original.id}`}
            aria-label={row.getIsExpanded() ? `Hide details for ${row.original.customer.name}` : `Show details for ${row.original.customer.name}`}
          >
            <ChevronDown aria-hidden="true" className={row.getIsExpanded() ? 'rotate-180 transition-transform' : 'transition-transform'} />
          </Button>
          <Button asChild size="icon" variant="ghost" className="size-7">
            <Link href={`${basePath}/${row.original.id}`} aria-label={`Open lead ${row.original.customer.name}`}>
              <ArrowUpRight aria-hidden="true" />
            </Link>
          </Button>
        </div>
      ),
    }),
  ]);
  const columnVisibility: ColumnVisibilityState = fullTable
    ? { advisor: showAdvisor }
    : {
        advisor: showAdvisor,
        kbsRef: false,
        bankApplicationNo: false,
        bankApplicationReference: false,
        leadCreatedAt: false,
        bankCreationDate: false,
        remarks: false,
        lastMatchedAt: false,
      };
  return (
    <div className="grid min-w-0 gap-3">
      <DataTable
        columns={columns}
        data={rows}
        getRowId={(row) => row.id}
        responsive={!fullTable}
        className={fullTable ? 'min-w-[1800px]' : showAdvisor ? 'lead-overview-table with-advisor' : 'lead-overview-table'}
        containerClassName="rounded-none! border-0! lg:h-full lg:overflow-y-auto"
        initialSorting={[{ id: 'leadCreatedAt', desc: true }]}
        columnVisibility={columnVisibility}
        renderSubRow={(row) => <RawPanel row={row.original} showMis={basePath.startsWith('/admin')} />}
        getSubRowId={(row) => `lead-details-${row.id}`}
        getRowProps={(row) => ({ 'data-collision': row.possibleCollision || undefined })}
        emptyRow={
          <EmptyState
            icon={ListChecks}
            title="No leads match."
            description="Try clearing a filter or widening the date range."
          />
        }
      />
    </div>
  );
}

/** `showMis`: the batch and the file's own column names, Admin panel only (F-826). */
function RawPanel({ row, showMis }: { row: LeadStatusRow; showMis: boolean }) {
  const awaiting = row.matched ? 'Not reported' : AWAITING_BANK_UPDATE;
  const blank = <em className="text-fg-3">blank</em>;
  return (
    <div className="grid gap-4 rounded-xl border border-border bg-card p-4 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <ProvenanceChip
          provenance="BANK_MIS"
          asOf={row.lastMatchedAt}
          batchRef={showMis ? row.stage.batchRef : null}
        />
        {!row.matched ? (
          <span className="text-muted-foreground">
            No bank update for this lead yet.
          </span>
        ) : null}
      </div>
      <KeyValueGrid
        cols={3}
        className="[&_dd]:text-xs"
        items={[
          ['KBS Lead ID', <code key="k">{row.kbsRef}</code>],
          ['Bank Application No.', row.bankApplicationNo ?? awaiting],
          ['Bank Application Reference', row.bankApplicationReference ?? awaiting],
          ['KBS lead created', formatDateTime(row.leadCreatedAt)],
          [
            'Bank creation date',
            row.bankCreationDate.value
              ? `${formatDateTime(row.bankCreationDate.value)}${showMis ? ` · ${row.bankCreationDate.source}` : ''}`
              : awaiting,
          ],
          [showMis ? 'CURRENT_STAGE (raw)' : 'Stage', row.stage.raw ?? blank],
          [showMis ? 'FINAL_DECISION (raw)' : 'Decision', row.decision.raw ?? blank],
          [showMis ? 'Card Activation Staus (raw)' : 'Card activation', row.activation.raw ?? blank],
          ['Bank reason preview', row.remarksPreview ?? <em className="text-fg-3">none reported</em>],
          [
            'Bank reference (KBS linkage)',
            row.bankReference
              ? `${row.bankReference.kind} ${row.bankReference.value} · ${row.bankReference.status === 'VERIFIED_BY_MIS_MATCH' ? 'verified by the bank' : 'unverified'}`
              : 'not yet available',
          ],
          ['Authorised actions', row.actions.map((a) => a.toLowerCase().replace(/_/g, ' ')).join(' · ')],
        ]}
      />
    </div>
  );
}
