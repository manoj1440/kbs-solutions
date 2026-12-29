import { type AdminTodayResponse, type AdminTrendResponse, type CallingRecordsSummary, formatInr, type LeadStatusRow } from '@kbs/shared';
import { CalendarClock, CalendarRange, ChevronRight, ClipboardCheck, type LucideIcon, PhoneOutgoing, Search, TriangleAlert, Wallet } from 'lucide-react';
import Form from 'next/form';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { DeltaBadge, formatValue as n, StackedBars } from '@/components/ui/charts';
import { Callout, Figure, PillNav, selectClass } from '@/components/ui/kit';
import { istNow, PERIODS, resolvePeriod } from '@/lib/admin-overview';
import { ApiError, apiFetch } from '@/lib/api';
import { cn } from '@/lib/utils';

import { RecentLeadsTable } from './recent-leads-table';

export const metadata = { title: 'Business overview' };

interface Metric {
  value: number;
  amountInr?: number;
}
interface Home {
  range: { from: string | null; to: string | null };
  people: Record<'TELECALLER' | 'MANAGER' | 'ADVISOR' | 'ACCOUNTS', { total: number; active: number }>;
  cumulative: {
    mis: { total: number; approved: number; declined: number; inProcess: number; cardsActive: number; cardsInactive: number; activationBlank: number };
    payouts: { eligible: { amountInr: number }; paid: { amountInr: number } };
  };
  business: {
    leads: { created: Metric; misMatched: Metric; awaitingMis: Metric };
    approved: number;
    activated: number;
    declined: number;
    inProcess: number;
    payouts: { eligible: Metric; requested: Metric; approvedUnpaid: Metric; onHold: Metric; paid: Metric };
  };
  calling: {
    calls: { attempts: Metric; failedBeforeProvider: Metric; connected: Metric; notAnswered: Metric; failed: Metric; uniqueCustomersContacted: Metric };
    callbacks: { due: Metric; completed: Metric };
    outcomes: Record<string, Metric | undefined>;
    shares: { total: Metric; delivered: Metric };
    pipeline: CallingRecordsSummary;
  };
  /** F-814: the equal-length period before [from, to] */
  previous: { leads: number; approved: number; activated: number; payoutEarnedInr: number; calls: number; connected: number } | null;
  recentLeads: LeadStatusRow[];
  asOf: string;
  note: string;
}

/** Outcomes that mean the customer showed interest (CallOutcome enum). */
const INTERESTED_OUTCOMES = ['CONNECTED_INTERESTED', 'CONNECTED_LINK_OR_PDF_SHARED'] as const;
const interested = (outcomes: Record<string, Metric | undefined>) => INTERESTED_OUTCOMES.reduce((n, k) => n + (outcomes[k]?.value ?? 0), 0);

const DAY = 86_400_000;
const day = (d: string) => new Date(`${d}T00:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const pct = (v: number, of: number) => `${of ? Math.round((v / of) * 100) : 0}%`;

const PANEL = 'min-w-0 rounded-md border border-border bg-card';

function Panel({ title, note, action, className, children }: { title: string; note?: string; action?: { href: string; label: string }; className?: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className={cn(PANEL, 'flex flex-col p-5', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        {action ? (
          <Link href={action.href} prefetch={false} className="shrink-0 text-xs font-medium text-brand-strong hover:underline">
            {action.label}
          </Link>
        ) : null}
      </div>
      {note ? <p data-skeleton="text" className="mt-0.5 text-xs text-muted-foreground">{note}</p> : null}
      {children}
    </section>
  );
}

/** Label on the left, figure on the right. The calling and all-time lists share it, so their rows line up. */
function Rows({ items }: { items: { label: string; value: string; note?: string; href?: string }[] }) {
  return (
    <dl className="mt-3 divide-y divide-border-subtle border-t border-border-subtle">
      {items.map((r) => (
        <div key={r.label} className="flex items-baseline justify-between gap-3 py-2.5 last:pb-0">
          <dt className="min-w-0 text-ui text-fg-2">
            {r.href ? (
              <Link href={r.href} prefetch={false} className="hover:text-foreground hover:underline">
                {r.label}
              </Link>
            ) : (
              r.label
            )}
          </dt>
          <dd data-skeleton="text" className="shrink-0 text-sm font-semibold text-foreground tabular-nums">
            {r.note ? <span className="mr-2 text-xs font-normal text-muted-foreground">{r.note}</span> : null}
            {r.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

interface Queue {
  title: string;
  icon: LucideIcon;
  count: number;
  detail: string;
  href?: string;
  items?: { key: string; href: string; title: string; meta: string }[];
}

function QueueRow({ icon: Icon, title, count, detail, href, items }: Queue) {
  const cls = 'flex items-center gap-3 py-2.5 text-left hover:[&_.queue-title]:underline';
  const body = (
    <>
      <span className={cn('grid size-8 shrink-0 place-items-center rounded-sm', count ? 'bg-brand-soft text-brand-strong' : 'bg-surface-muted text-fg-3')}>
        <Icon className="size-4" strokeWidth={1.75} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="queue-title block text-ui font-medium text-foreground">{title}</span>
        <span className="block truncate text-xs text-muted-foreground">{detail}</span>
      </span>
      <span className={cn('text-sm tabular-nums', count ? 'font-semibold text-foreground' : 'text-muted-foreground')}>{n(count)}</span>
      <ChevronRight className="size-4 shrink-0 text-fg-3 transition-transform group-open/queue:rotate-90" aria-hidden="true" />
    </>
  );
  // follow-ups have no list page of their own, so the row opens to show them
  return items?.length ? (
    <details className="group/queue">
      <summary className={cn(cls, 'cursor-pointer list-none [&::-webkit-details-marker]:hidden')}>{body}</summary>
      <ul className="pb-2 pl-11">
        {items.map((it) => (
          <li key={it.key}>
            <Link href={it.href} prefetch={false} className="block rounded-sm py-1.5 hover:underline">
              <span className="block truncate text-ui text-foreground">{it.title}</span>
              <span className="block truncate text-xs text-muted-foreground">{it.meta}</span>
            </Link>
          </li>
        ))}
        {count > items.length ? <li className="py-1.5 text-xs text-muted-foreground">{`The ${items.length} oldest of ${n(count)}`}</li> : null}
      </ul>
    </details>
  ) : (
    <Link href={href ?? '/admin/calling-list'} prefetch={false} className={cls}>
      {body}
    </Link>
  );
}

/**
 * Business overview (Admin home, F-829): the one thing to do now, the period's money, leads and calls, then what else
 * waits, calling, the all-time position and the newest leads. Every figure appears once. Bank figures are the bank
 * status as the bank reported it (INV-01..03).
 */
export default async function AdminHome({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const period = resolvePeriod(sp);
  const qs = new URLSearchParams();
  if (period.current.from) qs.set('from', period.current.from);
  if (period.current.to) qs.set('to', period.current.to);
  const qsStr = qs.toString();
  // the chart needs a window: the period itself when it spans a week or more, otherwise the 14 days ending with it
  const clock = istNow();
  const todayIst = clock.today;
  const to = period.current.to ?? todayIst;
  const from = period.current.from && Date.parse(to) - Date.parse(period.current.from) >= 6 * DAY ? period.current.from : shift(to, -13);
  const trendIsPeriod = from === period.current.from;
  // past about six weeks daily bars are too thin to read; the last week may be cut short by today
  const trendDays = Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1;
  const weekly = trendDays > 45;
  const lastWeekDays = trendDays % 7;

  let home: Home;
  const [homeRes, trendRes, todayRes] = await Promise.allSettled([
    apiFetch<Home>(`/dashboards/admin/home${qsStr ? `?${qsStr}` : ''}`),
    apiFetch<AdminTrendResponse>(`/dashboards/admin/trend?from=${from}&to=${to}&bucket=${weekly ? 'week' : 'day'}`),
    apiFetch<AdminTodayResponse>('/dashboards/admin/today'),
  ]);
  if (homeRes.status === 'fulfilled') home = homeRes.value.data;
  else {
    if (homeRes.reason instanceof ApiError && homeRes.reason.status === 401) redirect('/login?next=%2Fadmin');
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-xl font-semibold text-foreground">Business overview</h1>
        <Callout tone="warning" icon={TriangleAlert} role="alert" title="Dashboard data could not be loaded.">
          Refresh to retry. Unavailable figures are not zero.
        </Callout>
      </div>
    );
  }
  const trend = trendRes.status === 'fulfilled' ? trendRes.value.data : null;
  const today = todayRes.status === 'fulfilled' ? todayRes.value.data : null;

  const { people, cumulative, business, calling, recentLeads, previous: prev } = home;
  const { calls, pipeline } = calling;
  const { payouts } = business;
  const rangeLabel = home.range.from || home.range.to ? (home.range.from === home.range.to ? day(home.range.to!) : `${home.range.from ? day(home.range.from) : 'Start'} to ${home.range.to ? day(home.range.to) : 'today'}`) : 'All time';
  const notCalled = pipeline.byStatus.UNTOUCHED ?? 0;
  const worked = Math.max(0, pipeline.total - notCalled - (pipeline.byStatus.UNASSIGNED ?? 0));
  const leads = business.leads.created.value;
  const plural = (count: number, one: string, many: string) => `${n(count)} ${count === 1 ? one : many}`;

  const earned = payouts.eligible.amountInr ?? 0;
  const paid = payouts.paid.amountInr ?? 0;
  const inProgress = (payouts.requested.amountInr ?? 0) + (payouts.approvedUnpaid.amountInr ?? 0);
  const onHold = payouts.onHold.amountInr ?? 0;
  // in paise, and the remainder covers money still in its holding period, so the parts always add up to the total
  const unclaimed = Math.max(0, [earned, -paid, -inProgress, -onHold].reduce((t, v) => t + Math.round(v * 100), 0)) / 100;
  const parts = [
    { label: 'Paid', amount: paid, bar: 'bg-success' },
    { label: 'Requested or approved', amount: inProgress, bar: 'bg-brand' },
    { label: 'Not requested yet', amount: unclaimed, bar: 'bg-border-strong' },
    ...(onHold ? [{ label: 'On hold', amount: onHold, bar: 'bg-amber-500' }] : []),
  ];

  const kpis = [
    { label: 'Leads created', value: leads, prev: prev?.leads, hint: `${n(business.leads.awaitingMis.value)} awaiting bank`, href: '/admin/leads' },
    { label: 'Bank approved', value: business.approved, prev: prev?.approved, hint: `${pct(business.approved, leads)} of leads` },
    { label: 'Cards activated', value: business.activated, prev: prev?.activated, hint: `${pct(business.activated, leads)} of leads` },
    { label: 'Calls connected', value: calls.connected.value, prev: prev?.connected, hint: `${pct(calls.connected.value, calls.attempts.value)} of attempts`, href: '/admin/calling-list/performance' },
  ];

  const uncalled: Queue = { title: 'People not called yet', icon: PhoneOutgoing, count: notCalled, detail: `${n(worked)} of ${n(pipeline.total)} worked`, href: '/admin/calling-list?status=UNTOUCHED' };
  const queues: Queue[] = today
    ? [
        {
          title: 'Payout approvals',
          icon: Wallet,
          count: today.payoutApprovals.count,
          detail: today.payoutApprovals.items[0] ? `${today.payoutApprovals.items[0].advisorName ?? today.payoutApprovals.items[0].publicRef}, ${today.payoutApprovals.items[0].amountInr ? formatInr(today.payoutApprovals.items[0].amountInr) : plural(today.payoutApprovals.items[0].cards, 'card', 'cards')}` : 'None waiting for you',
          href: '/admin/payouts/requests?awaitingMe=true',
        },
        {
          title: 'Advisor approvals',
          icon: ClipboardCheck,
          count: today.onboarding.count,
          detail: today.onboarding.items[0] ? (today.onboarding.items[0].fullName ?? today.onboarding.items[0].publicRef) : 'None waiting for review',
          href: '/admin/onboarding',
        },
        {
          title: 'Follow-ups due',
          icon: CalendarClock,
          count: today.followUps.count,
          detail: today.followUps.overdue ? `${n(today.followUps.overdue)} overdue` : today.followUps.count ? 'Due today' : 'Nothing due today',
          items: today.followUps.items.map((t) => ({ key: t.id, href: t.leadId ? `/admin/leads/${t.leadId}` : '/admin/calling-list', title: t.text, meta: `${t.ownerName ? `${t.ownerName}, ` : ''}due ${day(new Date(t.dueAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }))}` })),
        },
        uncalled,
      ]
    : [uncalled];

  // the page's one message and one primary button: whatever waits on the Admin, in this order
  const next = today?.payoutApprovals.count
    ? { title: `${plural(today.payoutApprovals.count, 'payout request needs', 'payout requests need')} your approval`, text: 'Sellers are paid once you approve and Accounts records the transfer.', href: '/admin/payouts/requests?awaitingMe=true', label: 'Review payouts' }
    : today?.onboarding.count
      ? { title: `${plural(today.onboarding.count, 'advisor is', 'advisors are')} waiting for approval`, text: 'They can start adding leads once you approve them.', href: '/admin/onboarding', label: 'Review advisors' }
      : notCalled
        ? { title: `${plural(notCalled, 'person has', 'people have')} not been called yet`, text: `${n(worked)} of ${n(pipeline.total)} calling records worked. ${plural(pipeline.followUpsDue, 'follow-up', 'follow-ups')} due.`, href: '/admin/calling-list?status=UNTOUCHED', label: 'View calling records' }
        : null;

  return (
    <div className="flex flex-col gap-4">
      <header className="relative z-20 flex flex-wrap items-end justify-between gap-x-4 gap-y-3 pt-1">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-foreground">Business overview</h1>
          <p className="mt-1 text-sm text-muted-foreground">{clock.dateLabel}</p>
        </div>
        <div className="flex max-w-full min-w-0 flex-wrap items-center gap-2">
          <PillNav label="Period" active={`/admin?period=${period.key}`} items={PERIODS.map((p) => ({ href: `/admin?period=${p.key}`, label: p.label }))} />
          <details data-popover className="group/period relative">
            <summary
              className={cn(
                'inline-flex h-10 cursor-pointer list-none items-center gap-2 rounded-md border border-border bg-card px-3 text-ui font-medium text-fg-2 hover:text-foreground [&::-webkit-details-marker]:hidden',
                period.key === 'custom' && 'text-foreground border-border-strong',
              )}
            >
              <CalendarRange className="size-4 text-fg-3" aria-hidden="true" />
              {period.key === 'custom' ? rangeLabel : 'Choose dates'}
            </summary>
            <Form action="/admin" className="absolute left-0 z-20 mt-2 grid w-64 gap-3 rounded-2xl bg-card p-4 shadow-pop sm:right-0 sm:left-auto">
              <label className="grid gap-1 text-xs font-medium text-fg-2">
                From
                <input type="date" name="from" defaultValue={sp.from ?? period.current.from ?? ''} className={selectClass} />
              </label>
              <label className="grid gap-1 text-xs font-medium text-fg-2">
                To
                <input type="date" name="to" defaultValue={sp.to ?? period.current.to ?? ''} className={selectClass} />
              </label>
              <Button type="submit">Show these dates</Button>
            </Form>
          </details>
        </div>
      </header>

      {next ? (
        <aside aria-label="Next step" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-md border border-brand/20 bg-brand-soft/50 px-5 py-4">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">{next.title}</p>
            <p className="mt-0.5 text-ui text-fg-2">{next.text}</p>
          </div>
          <Button asChild>
            <Link href={next.href} prefetch={false}>
              {next.label}
            </Link>
          </Button>
        </aside>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <Panel title="Payout earned" action={{ href: '/admin/payouts/requests', label: 'Payout requests' }}>
          <div className="mt-2">
            <Figure value={formatInr(earned)} max={2} className="leading-10 text-foreground" />
          </div>
          <p data-skeleton="text" className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <span>{plural(payouts.eligible.value, 'payout', 'payouts')}</span>
            {prev?.payoutEarnedInr && prev.payoutEarnedInr !== earned ? <DeltaBadge current={earned} previous={prev.payoutEarnedInr} suffix="" /> : null}
          </p>
          <div data-skeleton="block" className="mt-auto pt-5">
            <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-surface-muted" aria-hidden="true">
              {parts.map((x) => (x.amount > 0 ? <span key={x.label} className={x.bar} style={{ flexGrow: x.amount, minWidth: 4 }} /> : null))}
            </div>
            <dl className="mt-3 grid gap-1.5 text-ui">
              {parts.map((x) => (
                <div key={x.label} className="flex items-baseline justify-between gap-3">
                  <dt className="flex min-w-0 items-center gap-2 text-fg-2">
                    <span className={cn('size-2 shrink-0 rounded-full', x.bar)} aria-hidden="true" />
                    {x.label}
                  </dt>
                  <dd className="shrink-0 font-medium text-foreground tabular-nums">{formatInr(x.amount)}</dd>
                </div>
              ))}
            </dl>
          </div>
        </Panel>

        <section aria-label="Leads and calls" className={cn(PANEL, 'grid grid-cols-2 gap-px overflow-hidden bg-border')}>
          {kpis.map((k) => {
            const body = (
              <>
                <span className="block text-ui font-medium text-fg-2">{k.label}</span>
                <span className="mt-1.5 block">
                  <Figure value={n(k.value)} max={1.75} className="leading-9 text-foreground" />
                </span>
                <span data-skeleton="text" className="mt-0.5 flex flex-col items-start text-xs text-muted-foreground">
                  <span>{k.hint}</span>
                  {k.prev && k.prev !== k.value ? <DeltaBadge current={k.value} previous={k.prev} suffix="" /> : null}
                </span>
              </>
            );
            const cls = 'min-w-0 bg-card p-5';
            return k.href ? (
              <Link key={k.label} href={k.href} prefetch={false} className={cn(cls, 'transition-colors hover:bg-surface-muted focus-visible:-outline-offset-2!')}>
                {body}
              </Link>
            ) : (
              <div key={k.label} className={cls}>
                {body}
              </div>
            );
          })}
        </section>

        <Panel title="Leads and approvals" note={`${trendIsPeriod ? '' : 'Last 14 days, '}${day(from)} to ${day(to)}, ${weekly ? `by week${lastWeekDays ? ` (last bar: ${plural(lastWeekDays, 'day', 'days')})` : ''}` : 'by lead created date'}`} className="lg:max-xl:col-span-2">
          {trend ? (
            <div data-skeleton="block" className="mt-auto pt-4">
              <p className="mb-3 flex items-center gap-4 text-xs text-fg-2">
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-foreground" aria-hidden="true" />
                  Bank approved
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-brand" aria-hidden="true" />
                  Other leads
                </span>
              </p>
              <StackedBars
                title="Leads created, split into bank approved and other leads"
                labels={trend.points.map((p) => day(p.start))}
                base={trend.points.map((p) => p.approved)}
                rest={trend.points.map((p) => Math.max(0, p.leads - p.approved))}
                baseLabel="Bank approved"
                restLabel="Other leads"
              />
            </div>
          ) : (
            <Callout className="mt-4" tone="warning" icon={TriangleAlert} title="Trend could not be loaded.">
              Refresh to retry. The other figures are unaffected.
            </Callout>
          )}
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <aside aria-label="Today" className={cn(PANEL, 'p-5 lg:max-xl:col-span-2')}>
          <h2 className="text-sm font-semibold text-foreground">Waiting for action</h2>
          {today ? null : (
            <Callout className="mt-3" tone="warning" icon={TriangleAlert} title="Today's queues could not be loaded.">
              Refresh to retry.
            </Callout>
          )}
          <div className="mt-3 -mb-2.5 divide-y divide-border-subtle border-t border-border-subtle">
            {queues.map((q) => (
              <QueueRow key={q.title} {...q} />
            ))}
          </div>
        </aside>

        <Panel title="Calling performance" action={{ href: '/admin/calling-list/performance', label: 'By caller' }}>
          <Rows
            items={[
              { label: 'Call attempts', value: n(calls.attempts.value) },
              { label: 'Not answered', value: n(calls.notAnswered.value) },
              { label: 'Customers contacted', value: n(calls.uniqueCustomersContacted.value) },
              { label: 'Interested', value: n(interested(calling.outcomes)) },
              { label: 'Links and PDFs shared', value: n(calling.shares.total.value) },
              { label: 'Callbacks done', value: n(calling.callbacks.completed.value) },
            ]}
          />
        </Panel>

        <Panel title="All time">
          <Rows
            items={[
              { label: 'Applications reported', value: n(cumulative.mis.total), href: '/admin/mis' },
              { label: 'Applications approved', value: n(cumulative.mis.approved) },
              { label: 'Cards active', value: n(cumulative.mis.cardsActive) },
              { label: 'Total payout earned', value: formatInr(cumulative.payouts.eligible.amountInr), href: '/admin/payouts/entitlements' },
              { label: 'Total payout paid', value: formatInr(cumulative.payouts.paid.amountInr) },
              { label: 'Active team', value: n(Object.values(people).reduce((t, r) => t + r.active, 0)), href: '/admin/users' },
            ]}
          />
        </Panel>
      </div>

      <section aria-label="Recent leads" className={cn(PANEL, 'overflow-hidden')}>
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <h2 className="text-sm font-semibold text-foreground">Recent leads</h2>
          <div className="flex items-center gap-2">
            <Form action="/admin/leads" className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-3" aria-hidden="true" />
              <input name="q" aria-label="Search leads" placeholder="Search leads" className={cn(selectClass, 'h-9 w-44 pl-9 sm:w-56')} />
            </Form>
            <Button asChild variant="outline" size="sm">
              <Link href="/admin/leads" prefetch={false}>
                All leads
              </Link>
            </Button>
          </div>
        </div>
        <RecentLeadsTable rows={recentLeads.slice(0, 5)} />
      </section>
    </div>
  );
}
