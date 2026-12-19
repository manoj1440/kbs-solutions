import { AWAITING_BANK_UPDATE, formatDate, type LeadStatusRow } from '@kbs/shared';
import {
  ArrowLeft,
  BadgeCheck,
  CheckCircle2,
  Clock,
  CreditCard,
  FileCheck2,
  GitBranch,
  Info,
  ListChecks,
  type LucideIcon,
  MessageSquareWarning,
  PauseCircle,
  Scale,
  SearchCheck,
  Send,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import type { EntitlementDto } from '@/components/entitlements-table';
import { Button } from '@/components/ui/button';
import {
  Avatar,
  Callout,
  EmptyState,
  humanize,
  KeyValueGrid,
  Meter,
  PageHeader,
  SectionCard,
  StatCard,
  StatGrid,
  StatusDot,
  type Tone,
} from '@/components/ui/kit';
import {
  type AdvisorTeamResponse,
  type Distribution,
  inr,
  type Metric,
  REPORTING_LABEL,
  SOURCE_LABEL,
} from '@/lib/advisor-team';
import { ApiError, apiFetch } from '@/lib/api';

import { type AdvisorRequestRow, AdvisorLeadsTable, AdvisorRequestsTable, AdvisorEntitlementsTable } from './advisor-detail-tables';

export const metadata = { title: 'Advisor details' };


function Tile({
  label,
  m,
  money,
  icon,
  tone,
  emphasis,
}: {
  label: string;
  m: Metric;
  money?: boolean;
  icon: LucideIcon;
  tone: Tone;
  emphasis?: boolean;
}) {
  return (
    <StatCard
      label={label}
      value={m.value}
      hint={
        money || m.denominator ? (
          <>
            {money ? <span className="font-medium tabular-nums">{inr(m.amountInr)}</span> : null}
            {money && m.denominator ? ' · ' : null}
            {m.denominator ? `of ${m.denominator.value} ${m.denominator.label}` : null}
          </>
        ) : null
      }
      source={SOURCE_LABEL[m.source] ?? m.source}
      icon={icon}
      tone={tone}
      emphasis={emphasis}
    />
  );
}

function Dist({ title, d, icon }: { title: string; d: Distribution; icon: LucideIcon }) {
  return (
    <SectionCard
      icon={icon}
      tone="indigo"
      title={title}
      description={
        <span data-skeleton="text">
          As reported by the bank · <span className="tabular-nums">{d.denominator.value}</span>{' '}
          {d.denominator.label}
        </span>
      }
    >
      {d.buckets.length ? (
        <ul data-skeleton="block" className="grid gap-3 text-sm">
          {d.buckets.map((b) => {
            const muted = b.value === AWAITING_BANK_UPDATE || b.value === 'Not reported';
            return (
              <li key={b.value} className="grid gap-1.5">
                <div className="flex items-baseline justify-between gap-3">
                  <span
                    className={
                      muted
                        ? 'text-muted-foreground'
                        : 'min-w-0 font-mono text-ui break-words text-foreground'
                    }
                  >
                    {b.value}
                  </span>
                  <span className="font-semibold text-foreground tabular-nums">{b.count}</span>
                </div>
                <Meter
                  value={b.count}
                  max={d.denominator.value}
                  tone={muted ? 'slate' : 'indigo'}
                  className="h-1.5"
                  label={`${b.value}: ${b.count} of ${d.denominator.value}`}
                />
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState icon={icon} title="No leads in this range." className="py-6" />
      )}
    </SectionCard>
  );
}

/** F-315: one Advisor's leads, bank results and payout history for their Manager (REQ-15 §15.3). Read-only evidence. */
export default async function ManagerAdvisorPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const qs = new URLSearchParams({ advisorId: id });
  for (const k of ['from', 'to', 'bankId'] as const) if (sp[k]) qs.set(k, sp[k] as string);
  let data: AdvisorTeamResponse;
  try {
    data = (await apiFetch<AdvisorTeamResponse>(`/dashboards/manager/advisors?${qs.toString()}`))
      .data;
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }
  const row = data.rows[0];
  if (!row) notFound();
  const [leads, requests, ents] = await Promise.all([
    apiFetch<LeadStatusRow[]>(`/leads?advisorId=${id}&pageSize=10`),
    apiFetch<AdvisorRequestRow[]>(`/payouts/requests?advisorId=${id}&pageSize=20`),
    apiFetch<EntitlementDto[]>(`/payouts/entitlements?advisorId=${id}&pageSize=20`),
  ]);
  const p = row.payouts;
  return (
    <div className="grid min-w-0 gap-6">
      <Link
        href="/manager/advisors"
        className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        Advisors
      </Link>

      <section className="relative overflow-hidden rounded-2xl border border-border bg-card p-5 shadow-card sm:p-6">
        <div className="relative grid gap-6">
          <div className="flex min-w-0 items-start gap-4">
            <Avatar
              name={row.user.fullName || row.user.publicRef}
              size="lg"
              className="shadow-sm ring-4 ring-card"
            />
            <PageHeader
              eyebrow="Team · Advisor"
              tone="violet"
              title={row.user.fullName || '(onboarding)'}
              meta={
                <>
                  <StatusDot tone={row.user.status === 'ACTIVE' ? 'emerald' : 'slate'}>
                    {humanize(row.user.status)}
                  </StatusDot>
                  <span className="font-mono text-muted-foreground">{row.user.publicRef}</span>
                </>
              }
            />
          </div>
          <div className="rounded-xl border border-border-subtle bg-surface-muted p-4">
            <KeyValueGrid
              cols={4}
              className="grid-cols-2"
              items={[
                [
                  'Mobile',
                  <span key="m" className="font-mono">
                    {row.user.mobileMasked ?? '—'}
                  </span>,
                ],
                ['Joined', formatDate(row.user.joinedAt)],
                [
                  'Reporting line',
                  row.reporting
                    ? `${REPORTING_LABEL[row.reporting.source] ?? row.reporting.source}${row.reporting.agentCode ? ` ${row.reporting.agentCode}` : ''}`
                    : '—',
                ],
                ['Since', row.reporting ? formatDate(row.reporting.since) : '—'],
              ]}
            />
          </div>
        </div>
      </section>

      <StatGrid>
        <Tile label="Leads created" m={row.leads.created} icon={ListChecks} tone="teal" emphasis />
        <Tile
          label="With a bank status"
          m={row.leads.misMatched}
          icon={FileCheck2}
          tone="indigo"
        />
        <Tile label="Eligible card events" m={p.eligible} money icon={SearchCheck} tone="indigo" />
        <Tile label="Paid card events" m={p.paid} money icon={CheckCircle2} tone="emerald" />
        <Tile label="Available to claim" m={p.available} money icon={Wallet} tone="teal" />
        <Tile label="Requested" m={p.requested} money icon={Send} tone="sky" />
        <Tile label="Approved, unpaid" m={p.approvedUnpaid} money icon={Clock} tone="amber" />
        <Tile label="On hold" m={p.onHold} money icon={PauseCircle} tone="slate" />
      </StatGrid>
      <Callout tone={row.awaitingManagerApproval ? 'warning' : 'neutral'} icon={Info}>
        {data.meta.note} Leads are dated by KBS lead creation; payout events by the bank update
        that made them eligible.{' '}
        {row.awaitingManagerApproval
          ? `${row.awaitingManagerApproval} request(s) are waiting for a Manager decision.`
          : ''}
      </Callout>

      <div className="grid gap-6 lg:grid-cols-3">
        <Dist title="Current stage" d={row.stage} icon={GitBranch} />
        <Dist title="Final decision" d={row.decision} icon={Scale} />
        <Dist title="Card activation" d={row.activation} icon={CreditCard} />
      </div>

      {row.bankReasons.top.length ? (
        <SectionCard
          icon={MessageSquareWarning}
          tone="amber"
          title="Bank reasons"
          description={`${row.bankReasons.leadsWithReason.value} of ${row.bankReasons.leadsWithReason.denominator?.value ?? 0} leads with a bank status carry a bank remark or decline reason.`}
        >
          <ul data-skeleton="block" className="divide-y divide-border-subtle text-sm">
            {row.bankReasons.top.map((r) => (
              <li
                key={r.value}
                className="flex items-baseline justify-between gap-3 py-2 first:pt-0 last:pb-0"
              >
                <span className="min-w-0 break-words text-foreground">{r.value}</span>
                <span className="font-semibold text-foreground tabular-nums">{r.count}</span>
              </li>
            ))}
          </ul>
        </SectionCard>
      ) : null}

      <SectionCard
        icon={ListChecks}
        tone="sky"
        title={`Leads · ${Number(leads.meta.total ?? leads.data.length)}`}
        description={`${leads.data.length < Number(leads.meta.total ?? 0) ? `Latest ${leads.data.length} shown · ` : ''}open a lead for every detail; stage, decision and activation are shown separately.`}
        actions={
          <Button asChild size="sm" variant="outline">
            <Link href={`/manager/leads?advisorId=${id}`}>All {Number(leads.meta.total ?? leads.data.length)} leads</Link>
          </Button>
        }
        flush={leads.data.length > 0}
      >
        <AdvisorLeadsTable rows={leads.data} />
      </SectionCard>

      <div className="grid items-start gap-6 xl:grid-cols-2">
        <SectionCard
          icon={Wallet}
          tone="teal"
          title="Payout requests"
          description="Newest first. Open a request to see both approvals and the Accounts payment record."
          flush={requests.data.length > 0}
        >
          <AdvisorRequestsTable rows={requests.data} />
        </SectionCard>
        <SectionCard
          icon={BadgeCheck}
          tone="emerald"
          title="Eligible card events"
          description="Payouts earned from bank-reported values under the approved rule. Paid events cannot be claimed again."
          flush={ents.data.length > 0}
        >
          <AdvisorEntitlementsTable rows={ents.data} />
        </SectionCard>
      </div>
    </div>
  );
}
