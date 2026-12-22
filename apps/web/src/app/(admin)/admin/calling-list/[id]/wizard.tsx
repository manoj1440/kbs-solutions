'use client';

import { ApiClientError, formatDateTime } from '@kbs/shared';
import { ArrowLeft, Check, CheckCircle2, ClipboardCheck, EyeOff, FileSpreadsheet, Info, ListChecks, Phone, RotateCw, ShieldAlert, ShieldCheck, TableProperties, UserCheck, Users } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { columnHelper, DataTable } from '@/components/data-table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Callout, EmptyState, Field, humanize, Figure, Meter, PageHeader, SectionCard, StatCard, StatGrid, TONE, type Tone } from '@/components/ui/kit';
import { clientApi } from '@/lib/client-api';
import { cn } from '@/lib/utils';

const STEPS = ['Upload', 'Check', 'Confirm import'] as const;

/** F-806/F-816: progress indicator for the import steps (presentation only). `current` = index of the step in progress; 3 = all done. */
export function ImportSteps({ current, failed }: { current: number; failed?: boolean }) {
  return (
    <ol aria-label="Import steps" className="grid grid-cols-3 gap-1 sm:gap-2">
      {STEPS.map((label, i) => {
        const done = i < current;
        const on = i === current;
        return (
          <li key={label} aria-current={on ? 'step' : undefined} className="relative flex min-w-0 flex-col items-center gap-1.5 text-center">
            {i > 0 ? <span aria-hidden="true" className={cn('absolute top-4 right-[calc(50%+1rem)] h-0.5 w-[calc(100%-1.5rem)] rounded-full', done || on ? 'bg-stone-800' : 'bg-surface-strong')} /> : null}
            <span
              className={cn(
                'relative z-10 inline-flex size-8 items-center justify-center rounded-full text-xs font-semibold ring-4 ring-card tabular-nums',
                done ? 'bg-primary text-primary-foreground' : on ? (failed ? 'bg-rose-600 text-white' : 'bg-foreground text-background') : 'bg-muted text-muted-foreground',
              )}
            >
              {done ? <Check className="size-4" aria-hidden="true" /> : i + 1}
            </span>
            <span className={cn('text-2xs leading-tight font-medium sm:text-xs', done ? 'text-stone-900' : on ? 'text-foreground' : 'text-muted-foreground')}>
              {label}
              <span className="sr-only">{done ? ' (done)' : on ? ' (current)' : ''}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const STEP_OF: Record<BatchDetail['status'], number> = { UPLOADED: 1, VALIDATED: 2, IMPORTED: 3, FAILED: 1, REJECTED: 1 };
const STATUS_VARIANT: Record<BatchDetail['status'], 'info' | 'warning' | 'success' | 'destructive' | 'unknown'> = { UPLOADED: 'info', VALIDATED: 'warning', IMPORTED: 'success', FAILED: 'destructive', REJECTED: 'unknown' };

function Count({ label, value, total, tone, icon: Icon }: { label: string; value: number; total: number; tone: Tone; icon: typeof Check }) {
  return (
    <div className="min-w-0 rounded-xl border border-border bg-card p-3.5">
      <div className="flex items-center gap-2 text-xs font-medium text-fg-2">
        <Icon className={cn('size-3.5', TONE[tone].text)} aria-hidden="true" />
        {label}
      </div>
      <div className="mt-1">
        <Figure value={value} max={1.25} className="leading-7 text-foreground" />
      </div>
      <Meter value={value} max={total} tone={tone} className="mt-2 h-1.5" label={label} />
    </div>
  );
}

export interface Mapping {
  name: string;
  mobile: string;
  pincode: string;
  pan?: string | null;
}
export interface BatchDetail {
  id: string;
  publicRef: string;
  status: 'UPLOADED' | 'VALIDATED' | 'IMPORTED' | 'FAILED' | 'REJECTED';
  file: { originalName: string; sizeBytes: number };
  uploader: { id: string; fullName: string };
  uploadedAt: string;
  sheetName: string | null;
  headerMapping: { headers: string[]; sheets: string[]; proposed: Partial<Mapping>; confirmed: Mapping | null } | null;
  totals: { rows?: number; imported?: number; needsReview?: number; excluded?: number; byIssue?: Record<string, number>; validation?: { accepted: number; needsReview: number; excluded: number; byIssue: Record<string, number> } } | null;
  consentRepresentationConfirmed: boolean;
  sourceVendor: string | null;
  permittedUseBasis: string | null;
  allocatedAt: string | null;
  allocationAllowed: boolean;
  complianceGlobalConfirmed: boolean;
  allocation: { byReviewStatus: Record<string, number>; assigned: number; unassigned: number; hidden: number; suppressed: number } | null;
  preview?: PreviewRow[];
}
interface PreviewRow {
  row: number;
  name?: string;
  mobile?: string;
  pincode?: string;
  pan?: string;
}
interface ReviewRow {
  id: string;
  sourceRowNumber: number;
  fullName: string;
  mobileMasked: string;
  pincode: string;
  location: string;
  panLast4: string | null;
  reviewStatus: string;
  reviewReason: string | null;
}
interface AllocationRun {
  ran: boolean;
  blockedReason?: string;
  assigned: number;
  unassigned: number;
}

const ISSUE_LABEL: Record<string, string> = {
  INVALID_MOBILE: 'Invalid mobile',
  INVALID_PINCODE: 'Invalid pincode',
  BLANK_NAME: 'Blank name',
  INVALID_PAN: 'PAN format (warning only)',
  DUPLICATE_IN_BATCH: 'Duplicate within file',
  DUPLICATE_OF_EXISTING: 'Already an active customer',
  SUPPRESSED: 'Do-not-contact (suppressed)',
};

export function BatchWizard({ initial }: { initial: BatchDetail }) {
  const router = useRouter();
  const [batch, setBatch] = useState<BatchDetail>(initial);
  const hm = batch.headerMapping;
  const [attest, setAttest] = useState(false);
  const [vendor, setVendor] = useState('');
  const [basis, setBasis] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const fail = (e: unknown, fallback: string) => setMsg({ ok: false, text: e instanceof ApiClientError ? e.message : fallback });

  /** Batches uploaded before F-816 still sit in UPLOADED: check them with the columns read by name. */
  const check = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await clientApi.put<BatchDetail>(`/calling-list/batches/${batch.id}/mapping`, hm?.proposed ?? {});
      setBatch(r.data);
    } catch (e) {
      fail(e, 'This file is not in the customer-list format (NAME, MOBILE, Pincode).');
    } finally {
      setBusy(false);
    }
  };
  const allocationText = (a: AllocationRun) => `${a.assigned} record(s) allocated, ${a.unassigned} unassigned.${a.blockedReason === 'NO_ELIGIBLE_TELECALLER' ? ' No active, training-complete Telecaller is available yet.' : ''}`;
  const confirm = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await clientApi.post<BatchDetail & { allocation: AllocationRun }>(`/calling-list/batches/${batch.id}/confirm`, attest ? { consentRepresentationConfirmed: true, sourceVendor: vendor, permittedUseBasis: basis } : {});
      const fresh = await clientApi.get<BatchDetail>(`/calling-list/batches/${batch.id}`);
      setBatch(fresh.data);
      const a = r.data.allocation;
      setMsg({ ok: true, text: a.ran ? `Imported. ${allocationText(a)}` : `Imported. Allocation not run: ${a.blockedReason === 'COMPLIANCE_NOT_CONFIRMED' ? 'calling-list consent is not confirmed (compliance confirmation or per-batch attestation required).' : a.blockedReason}` });
      router.refresh();
    } catch (e) {
      fail(e, 'Could not confirm.');
    } finally {
      setBusy(false);
    }
  };
  /** A list imported without consent: record it now, and the waiting rows are allocated. */
  const confirmConsent = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await clientApi.post<BatchDetail & { allocation: AllocationRun }>(`/calling-list/batches/${batch.id}/consent`, { consentRepresentationConfirmed: true, sourceVendor: vendor, permittedUseBasis: basis });
      const fresh = await clientApi.get<BatchDetail>(`/calling-list/batches/${batch.id}`);
      setBatch(fresh.data);
      setMsg({ ok: true, text: `Consent confirmed. ${allocationText(r.data.allocation)}` });
      router.refresh();
    } catch (e) {
      fail(e, 'Could not confirm consent.');
    } finally {
      setBusy(false);
    }
  };
  const allocate = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await clientApi.post<AllocationRun>(`/calling-list/batches/${batch.id}/allocate`, {});
      const fresh = await clientApi.get<BatchDetail>(`/calling-list/batches/${batch.id}`);
      setBatch(fresh.data);
      setMsg({ ok: true, text: r.data.assigned > 0 ? `${r.data.assigned} record(s) allocated; ${r.data.unassigned} unassigned.` : r.data.blockedReason === 'NO_ELIGIBLE_TELECALLER' ? 'No active, training-complete Telecaller is available — records stay unassigned.' : 'Nothing to allocate.' });
    } catch (e) {
      fail(e, 'Could not allocate.');
    } finally {
      setBusy(false);
    }
  };


  const v = batch.totals?.validation;
  const vTotal = v ? v.accepted + v.needsReview + v.excluded : 0;
  const alloc = batch.allocation;
  const consentComplete = attest && vendor.trim() !== '' && basis.trim() !== '';
  const consentFields = (
    <>
      <label className="flex items-start gap-2 text-sm text-foreground">
        <input id="attest" type="checkbox" className="mt-0.5 size-4 shrink-0 accent-stone-900" checked={attest} onChange={(e) => setAttest(e.target.checked)} />I confirm this list was obtained with customer consent / a permitted use basis.
      </label>
      {attest ? (
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Source / vendor" htmlFor="vendor">
            <Input id="vendor" maxLength={200} value={vendor} onChange={(e) => setVendor(e.target.value)} />
          </Field>
          <Field label="Permitted-use basis" htmlFor="basis">
            <Input id="basis" maxLength={500} value={basis} onChange={(e) => setBasis(e.target.value)} />
          </Field>
        </div>
      ) : null}
    </>
  );
  return (
    <div className="grid gap-6">
      <PageHeader
        icon={Phone}
        eyebrow="Calling"
        title={`Batch ${batch.publicRef}`}
        description="Upload → check → confirm. Every batch keeps its file, uploader and time; rows are never redistributed automatically."
        actions={
          <Button variant="outline" asChild>
            <Link href="/admin/calling-list">
              <ArrowLeft />
              All batches
            </Link>
          </Button>
        }
        meta={
          <>
            <Badge variant={STATUS_VARIANT[batch.status] ?? 'info'}>{humanize(batch.status)}</Badge>
            <span className="inline-flex min-w-0 items-center gap-1">
              <FileSpreadsheet className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="break-all">{batch.file.originalName}</span>
            </span>
            <span>
              uploaded {formatDateTime(batch.uploadedAt)} by {batch.uploader.fullName} · sheet “{batch.sheetName}”
            </span>
          </>
        }
      >
        <div className="rounded-2xl border border-border bg-card px-3 py-4 shadow-card sm:px-6">
          <ImportSteps current={STEP_OF[batch.status] ?? 1} failed={batch.status === 'FAILED' || batch.status === 'REJECTED'} />
        </div>
      </PageHeader>
      {msg ? (
        <Callout tone={msg.ok ? 'neutral' : 'danger'} icon={msg.ok ? Info : ShieldAlert} role={msg.ok ? 'status' : 'alert'}>
          {msg.text}
        </Callout>
      ) : null}

      {batch.status === 'UPLOADED' ? (
        <Callout tone="neutral" icon={ClipboardCheck}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>This file has not been checked yet.</span>
            <Button size="sm" disabled={busy} onClick={check}>
              <ClipboardCheck />
              {busy ? 'Checking…' : 'Check file'}
            </Button>
          </div>
        </Callout>
      ) : null}

      {batch.preview?.length ? (
        <SectionCard icon={TableProperties} tone="sky" title={`Preview (first ${batch.preview.length} rows, masked)`} description="Mobile and PAN are never shown in full during import." flush>
          <PreviewTable rows={batch.preview} />
        </SectionCard>
      ) : null}

      {v && batch.status === 'VALIDATED' ? (
        <SectionCard
          icon={ListChecks}
          tone="amber"
          title="Check"
          description={
            <>
              {batch.totals?.rows} rows: <strong>{v.accepted}</strong> accepted · <strong>{v.needsReview}</strong> need review · <strong>{v.excluded}</strong> excluded.
            </>
          }
        >
          <div className="grid gap-5">
            <div className="grid gap-3 sm:grid-cols-3">
              <Count label="Accepted" value={v.accepted} total={vTotal} tone="emerald" icon={CheckCircle2} />
              <Count label="Need review" value={v.needsReview} total={vTotal} tone="amber" icon={ListChecks} />
              <Count label="Excluded" value={v.excluded} total={vTotal} tone="slate" icon={EyeOff} />
            </div>
            <ul className="grid gap-2 text-sm md:grid-cols-2">
              {Object.entries(v.byIssue).map(([k, n]) => (
                <li key={k} className="flex items-center gap-2 rounded-lg border border-border-subtle bg-surface-muted px-3 py-2">
                  <Badge variant={k === 'INVALID_PAN' ? 'info' : k.startsWith('DUPLICATE') || k === 'SUPPRESSED' ? 'unknown' : 'warning'} className="tabular-nums">
                    {n}
                  </Badge>{' '}
                  <span className="min-w-0 text-fg-2">{ISSUE_LABEL[k] ?? k}</span>
                </li>
              ))}
              {Object.keys(v.byIssue).length === 0 ? (
                <li className="flex items-center gap-2 text-muted-foreground">
                  <CheckCircle2 className="size-4 text-teal-600" aria-hidden="true" />
                  No issues found.
                </li>
              ) : null}
            </ul>
            <div className="grid gap-3 rounded-xl border border-stone-300 bg-stone-100/40 p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <ShieldCheck className="size-4 text-stone-900" aria-hidden="true" />Confirm import
              </h3>
              {batch.complianceGlobalConfirmed ? (
                <Callout tone="success" icon={ShieldCheck}>
                  Calling-list consent is confirmed by compliance (global setting) — accepted rows will be allocated right away.
                </Callout>
              ) : (
                <>
                  <Callout tone="warning" icon={ShieldAlert}>
                    Compliance has not confirmed calling-list consent globally. Attest for this batch to allow allocation, or import now and allocate later.
                  </Callout>
                  {consentFields}
                </>
              )}
              <div>
                <Button disabled={busy || (attest && !consentComplete)} onClick={confirm}>
                  <CheckCircle2 />
                  {busy ? 'Importing…' : `Import ${v.accepted + v.needsReview + v.excluded} rows`}
                </Button>
              </div>
            </div>
          </div>
        </SectionCard>
      ) : null}

      {batch.status === 'IMPORTED' ? (
        <>
          <StatGrid>
            <StatCard label="Imported" value={batch.totals?.imported ?? 0} hint="Accepted into calling" icon={CheckCircle2} tone="emerald" />
            <StatCard label="In review" value={batch.totals?.needsReview ?? 0} hint="Accept or exclude below" icon={ListChecks} tone={batch.totals?.needsReview ? 'amber' : 'slate'} />
            <StatCard label="Excluded" value={batch.totals?.excluded ?? 0} hint="Hidden, never deleted" icon={EyeOff} tone="slate" />
            <StatCard label="Assigned" value={alloc ? alloc.assigned : '—'} hint={alloc ? `${alloc.unassigned} unassigned` : 'No allocation yet'} icon={UserCheck} tone="teal" />
          </StatGrid>
          <SectionCard
            icon={Users}
            tone="teal"
            title="Totals"
            description={
              <>
                {batch.totals?.imported ?? 0} imported · {batch.totals?.needsReview ?? 0} in review · {batch.totals?.excluded ?? 0} excluded
                {batch.consentRepresentationConfirmed ? ` · attested (${batch.sourceVendor ?? '—'}; ${batch.permittedUseBasis ?? '—'})` : ''}
              </>
            }
          >
            <div className="grid gap-4">
              {alloc ? (
                <div className="grid gap-2">
                  <p className="text-sm text-fg-2">
                    Assigned <strong className="tabular-nums">{alloc.assigned}</strong> · unassigned <strong className="tabular-nums">{alloc.unassigned}</strong> · hidden <span className="tabular-nums">{alloc.hidden}</span> · suppressed{' '}
                    <span className="tabular-nums">{alloc.suppressed}</span>
                    {batch.allocatedAt ? ` · last allocation ${formatDateTime(batch.allocatedAt)}` : ''}
                  </p>
                  <Meter value={alloc.assigned} max={alloc.assigned + alloc.unassigned} tone="teal" label="Assigned share of allocatable records" />
                </div>
              ) : null}
              {!batch.allocationAllowed ? (
                <div className="grid gap-3">
                  <Callout tone="warning" icon={ShieldAlert}>
                    These customers cannot be called yet: consent is not confirmed for this list. Confirm it here to assign them to Telecallers.
                  </Callout>
                  {consentFields}
                  <div>
                    <Button disabled={busy || !consentComplete} onClick={confirmConsent}>
                      <ShieldCheck />
                      {busy ? 'Confirming…' : 'Confirm consent'}
                    </Button>
                  </div>
                </div>
              ) : alloc && alloc.unassigned > 0 ? (
                <div>
                  <Button disabled={busy} onClick={allocate}>
                    <UserCheck />
                    {busy ? 'Allocating…' : `Allocate ${alloc.unassigned} unassigned`}
                  </Button>
                </div>
              ) : null}
            </div>
          </SectionCard>
          <ReviewQueue batchId={batch.id} onChanged={async () => setBatch((await clientApi.get<BatchDetail>(`/calling-list/batches/${batch.id}`)).data)} />
        </>
      ) : null}
    </div>
  );
}

function ReviewQueue({ batchId, onChanged }: { batchId: string; onChanged: () => Promise<void> }) {
  const [rows, setRows] = useState<ReviewRow[] | null>(null);
  const [reason, setReason] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  // F-908 P5: a failed load is an error with a retry, never "Nothing to review".
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [acting, setActing] = useState<string | null>(null);
  const load = async () => {
    const r = await clientApi.get<ReviewRow[]>(`/calling-list/batches/${batchId}/rows?reviewStatus=NEEDS_REVIEW&pageSize=100`);
    setRows(r.data);
  };
  const firstLoad = async () => {
    setLoadErr(null);
    setRows(null);
    try {
      await load();
    } catch (e) {
      setLoadErr(e instanceof ApiClientError ? e.message : 'Could not load the review queue.');
    }
  };
  useEffect(() => {
    // first load after mount (was scheduled during render, which React rejects)
    const t = setTimeout(() => {
      clientApi
        .get<ReviewRow[]>(`/calling-list/batches/${batchId}/rows?reviewStatus=NEEDS_REVIEW&pageSize=100`)
        .then((r) => setRows(r.data))
        .catch((e: unknown) => setLoadErr(e instanceof ApiClientError ? e.message : 'Could not load the review queue.'));
    }, 0);
    return () => clearTimeout(t);
  }, [batchId]);
  const act = async (id: string, action: 'ACCEPT' | 'EXCLUDE') => {
    if (acting) return;
    setErr(null);
    setActing(id);
    try {
      await clientApi.post(`/calling-list/records/${id}/review`, { action, reason: reason[id] ?? '' });
      await load();
      await onChanged();
    } catch (e) {
      setErr(e instanceof ApiClientError ? e.message : 'Could not review this row. Try again.');
    } finally {
      setActing(null);
    }
  };
  return (
    <SectionCard
      icon={ListChecks}
      tone="amber"
      title="Review queue"
      description="Rows with invalid or suspicious data. Accepting allocates the row; excluding hides it (nothing is deleted). A reason is required."
      flush={!loadErr && rows?.length !== 0}
    >
      {err ? (
        <Callout tone="danger" icon={ShieldAlert} role="alert" className={rows?.length !== 0 ? 'mx-5 mb-4 sm:mx-6' : 'mb-4'}>
          {err}
        </Callout>
      ) : null}
      {loadErr ? (
        <Callout tone="danger" icon={ShieldAlert} role="alert">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{loadErr}</span>
            <Button size="sm" variant="outline" onClick={() => void firstLoad()}>
              <RotateCw />
              Try again
            </Button>
          </div>
        </Callout>
      ) : rows?.length === 0 ? (
        <EmptyState icon={CheckCircle2} title="Nothing to review." description="Every imported row passed validation or has already been accepted or excluded." />
      ) : (
        <ReviewQueueTable rows={rows ?? []} reason={reason} setReason={setReason} act={act} acting={acting} />
      )}
    </SectionCard>
  );
}

const pv = columnHelper<PreviewRow>();
const rq = columnHelper<ReviewRow>();

function PreviewTable({ rows }: { rows: PreviewRow[] }) {
  const columns = pv.columns([
    pv.accessor('row', { header: 'Row', meta: { cellClassName: 'text-xs text-muted-foreground' } }),
    pv.accessor('name', { header: 'Name', meta: { cellClassName: 'font-medium text-foreground' } }),
    pv.accessor('mobile', { header: 'Mobile', meta: { cellClassName: 'font-mono text-xs' } }),
    pv.accessor('pincode', { header: 'Pincode', meta: { cellClassName: 'font-mono text-xs' } }),
    pv.accessor('pan', { header: 'PAN', meta: { cellClassName: 'font-mono text-xs' }, cell: ({ getValue }) => getValue() ?? '—' }),
  ]);
  return <DataTable columns={columns} data={rows} getRowId={(r) => String(r.row)} />;
}

function ReviewQueueTable({ rows, reason, setReason, act, acting }: { rows: ReviewRow[]; reason: Record<string, string>; setReason: (v: Record<string, string>) => void; act: (id: string, action: 'ACCEPT' | 'EXCLUDE') => void; acting: string | null }) {
  const columns = rq.columns([
    rq.accessor('sourceRowNumber', { header: 'Row', meta: { cellClassName: 'text-xs text-muted-foreground' } }),
    rq.accessor('fullName', { header: 'Name', meta: { cellClassName: 'font-medium text-foreground' } }),
    rq.accessor('mobileMasked', { header: 'Mobile', meta: { cellClassName: 'font-mono text-xs' } }),
    rq.display({
      id: 'location',
      header: 'Pincode · location',
      meta: { cellClassName: 'text-xs' },
      cell: ({ row }) => (
        <>
          <span className="font-mono">{row.original.pincode}</span> · {row.original.location}
        </>
      ),
    }),
    rq.accessor((r) => r.reviewReason ?? '', {
      id: 'issues',
      header: 'Issues',
      cell: ({ row }) => (
        <div className="flex flex-wrap gap-1">
          {(row.original.reviewReason ?? '')
            .split(',')
            .filter(Boolean)
            .map((i) => (
              <Badge key={i} variant="warning">
                {ISSUE_LABEL[i] ?? i}
              </Badge>
            ))}
        </div>
      ),
    }),
    rq.display({
      id: 'reason',
      header: 'Reason',
      cell: ({ row }) => (
        <Input aria-label={`reason ${row.original.sourceRowNumber}`} value={reason[row.original.id] ?? ''} onChange={(e) => setReason({ ...reason, [row.original.id]: e.target.value })} placeholder="why" className="min-w-32" />
      ),
    }),
    rq.display({
      id: 'actions',
      header: 'Actions',
      meta: { hideLabel: true },
      cell: ({ row }) => (
        <div className="flex gap-1">
          <Button size="sm" variant="outline" disabled={acting !== null} aria-busy={acting === row.original.id || undefined} onClick={() => act(row.original.id, 'ACCEPT')}>
            Accept
          </Button>
          <Button size="sm" variant="destructive" disabled={acting !== null} aria-busy={acting === row.original.id || undefined} onClick={() => act(row.original.id, 'EXCLUDE')}>
            Exclude
          </Button>
        </div>
      ),
    }),
  ]);
  return <DataTable columns={columns} data={rows} getRowId={(r) => r.id} />;
}
