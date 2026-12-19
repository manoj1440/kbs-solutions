import { type ConfigEntry, formatDateTime } from '@kbs/shared';
import {
  Archive,
  CircleCheck,
  ClipboardCheck,
  CreditCard,
  Files,
  FileSpreadsheet,
  GraduationCap,
  IdCard,
  KeyRound,
  LifeBuoy,
  ListChecks,
  type LucideIcon,
  Network,
  Palette,
  Phone,
  ScrollText,
  Settings2,
  ShieldCheck,
  Shuffle,
  Smartphone,
  Star,
  TriangleAlert,
  Wallet,
  Wifi,
} from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Callout, MiniStat, type Tone, StatStrip } from '@/components/ui/kit';
import { apiFetch } from '@/lib/api';

import { ConfigRowActions } from './config-row-actions';

export const metadata = { title: 'Configuration' };

/** Section label, icon and tone per key prefix (presentation only; unknown prefixes fall back to the prefix itself). */
const GROUP: Record<string, { label: string; icon: LucideIcon; tone: Tone }> = {
  app: { label: 'Mobile app updates', icon: Smartphone, tone: 'teal' },
  allocation: { label: 'Allocation', icon: Shuffle, tone: 'violet' },
  audit: { label: 'Audit', icon: ScrollText, tone: 'slate' },
  auth: { label: 'Auth', icon: KeyRound, tone: 'teal' },
  calling: { label: 'Calling', icon: Phone, tone: 'sky' },
  catalogue: { label: 'Catalogue', icon: CreditCard, tone: 'indigo' },
  compliance: { label: 'Compliance', icon: ShieldCheck, tone: 'rose' },
  files: { label: 'Files', icon: Files, tone: 'slate' },
  hierarchy: { label: 'Hierarchy', icon: Network, tone: 'violet' },
  idcard: { label: 'ID card', icon: IdCard, tone: 'indigo' },
  leads: { label: 'Leads', icon: ListChecks, tone: 'teal' },
  mis: { label: 'Bank MIS upload', icon: FileSpreadsheet, tone: 'indigo' },
  network: { label: 'Network', icon: Wifi, tone: 'sky' },
  onboarding: { label: 'Onboarding', icon: ClipboardCheck, tone: 'emerald' },
  payouts: { label: 'Payouts', icon: Wallet, tone: 'emerald' },
  retention: { label: 'Retention', icon: Archive, tone: 'amber' },
  support: { label: 'Support', icon: LifeBuoy, tone: 'sky' },
  training: { label: 'Training', icon: GraduationCap, tone: 'violet' },
  ux: { label: 'UX', icon: Palette, tone: 'slate' },
};
const groupMeta = (g: string) =>
  GROUP[g] ?? {
    label: g.charAt(0).toUpperCase() + g.slice(1),
    icon: Settings2,
    tone: 'slate' as Tone,
  };

type Flat = Record<string, unknown>;
const isFlat = (o: unknown): o is Flat =>
  !!o &&
  typeof o === 'object' &&
  !Array.isArray(o) &&
  Object.values(o).every((x) => x === null || typeof x !== 'object');
const pill =
  'rounded-md bg-surface-muted px-2 py-0.5 font-mono text-xs text-foreground ring-1 ring-border ring-inset';

/** One flat JSON object as `key: value` lines (values stay JSON, wrapping only between words). */
function FlatObject({ value }: { value: Flat }) {
  return (
    <dl className={`${pill} grid gap-0.5 py-1.5`}>
      {Object.entries(value).map(([k, v]) => (
        <div key={k} className="flex min-w-0 gap-1.5">
          <dt className="shrink-0 text-muted-foreground">{k}:</dt>
          <dd className="min-w-0 break-words">{JSON.stringify(v)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The stored value, shown exactly as JSON (never reworded). Arrays become chips; flat objects become key/value lines. */
function ConfigValue({ entry }: { entry: ConfigEntry }) {
  const v = entry.value;
  if (v === null || v === undefined)
    return (
      <span className="inline-flex rounded-md border border-dashed border-border-strong px-2 py-0.5 font-mono text-xs text-fg-3">
        unset
      </span>
    );
  const json = JSON.stringify(v);
  if (typeof v === 'object' && Object.keys(v).length === 0)
    return <code className={`${pill} inline-block`}>{json}</code>;
  if (Array.isArray(v) && v.every((x) => x === null || typeof x !== 'object'))
    return (
      <span className="flex flex-wrap gap-1" title={json}>
        {v.map((x, i) => (
          <code key={i} className={`${pill} break-words whitespace-pre-wrap`}>
            {JSON.stringify(x)}
          </code>
        ))}
      </span>
    );
  if (Array.isArray(v) && v.every(isFlat))
    return (
      <div className="grid max-h-64 gap-1.5 overflow-auto" title={json}>
        {v.map((x, i) => (
          <FlatObject key={i} value={x} />
        ))}
      </div>
    );
  if (isFlat(v)) return <FlatObject value={v} />;
  if (typeof v === 'object')
    return (
      <pre
        className={`${pill} block max-h-64 overflow-auto py-1.5 leading-relaxed break-words whitespace-pre-wrap`}
      >
        {JSON.stringify(v, null, 2)}
      </pre>
    );
  if (typeof v === 'boolean')
    return (
      <code
        className={`${pill} inline-flex items-center gap-1.5 ${v ? 'bg-teal-50 text-teal-800 ring-teal-200' : ''}`}
      >
        <span
          className={`size-1.5 rounded-full ${v ? 'bg-teal-500' : 'bg-fg-3'}`}
          aria-hidden="true"
        />
        {json}
      </code>
    );
  return (
    <code
      className={`${pill} inline-block tabular-nums [overflow-wrap:anywhere] whitespace-pre-wrap`}
    >
      {json}
    </code>
  );
}

/** Config key with a break opportunity after each dot, so long keys wrap at segments rather than mid-word. */
function Key({ name }: { name: string }) {
  return (
    <>
      {name.split('.').map((part, i) => (
        <span key={i}>
          {i ? '.' : ''}
          {i ? <wbr /> : null}
          {part}
        </span>
      ))}
    </>
  );
}

/** The catalogue's descriptions cite requirement numbers for developers; an Admin has no use for them. */
const plainDescription = (text: string) =>
  text
    .replace(/,?\s?(?:REQ|INV)-\d+(?: §[\d.]+)?/g, '')
    .replace(/\(\s+/g, '(')
    .replace(/\s*\(\)/g, '');

/** F-104 Admin: every config key grouped by prefix, with the REQ-28 §28.2 launch-gate status. */
export default async function ConfigPage() {
  const [cfg, gates] = await Promise.all([
    apiFetch<ConfigEntry[]>('/config'),
    apiFetch<{ key: string; description: string; isSet: boolean }[]>('/config/launch-gates'),
  ]);
  const open = gates.data.filter((g) => !g.isSet);
  const setCount = gates.data.length - open.length;
  const groups = new Map<string, ConfigEntry[]>();
  for (const c of cfg.data) {
    const g = c.key.split('.')[0] ?? 'other';
    groups.set(g, [...(groups.get(g) ?? []), c]);
  }
  const changed = cfg.data.filter((c) => c.updatedAt).length;
  return (
    <div className="flex flex-col gap-3 lg:h-[calc(100dvh-6rem)]">
      <h1 className="sr-only">Configuration</h1>
      <StatStrip cols={4}>
        <MiniStat
          label="Launch gates"
          value={`${setCount} / ${gates.data.length}`}
          hint={open.length ? `${open.length} ★ unset` : 'All ★ keys set'}
          tone={open.length ? 'amber' : 'emerald'}
        />
        <MiniStat
          label="Settings"
          value={cfg.data.length}
          hint={`${groups.size} sections`}
          tone="sky"
        />
        <MiniStat
          label="Changed by an Admin"
          value={changed}
          hint="Reasoned + audited"
          tone="violet"
        />
        <MiniStat
          label="Never changed"
          value={cfg.data.length - changed}
          hint="Seeded defaults"
          tone="slate"
        />
      </StatStrip>

      <section aria-label="Launch gates" className="shrink-0">
        {open.length ? (
          <Callout
            tone="warning"
            icon={TriangleAlert}
            title={`Launch gates: ${setCount} of ${gates.data.length} set`}
          >
            <p>These ★ keys need a value before production:</p>
            <ul className="mt-2 flex min-w-0 flex-wrap gap-1.5">
              {open.map((g) => (
                <li key={g.key} className="min-w-0">
                  <a
                    className="inline-flex max-w-full items-center gap-1 rounded-md bg-card px-2 py-0.5 font-mono text-xs break-all text-amber-900 ring-1 ring-amber-200 hover:bg-amber-100"
                    href={`#cfg-${g.key}`}
                    title={plainDescription(g.description)}
                  >
                    <Star className="size-3 shrink-0" aria-hidden="true" />
                    {g.key}
                  </a>
                </li>
              ))}
            </ul>
          </Callout>
        ) : (
          <Callout
            tone="success"
            icon={CircleCheck}
            title={`Launch gates: ${setCount} of ${gates.data.length} set`}
          >
            All ★ keys hold a value.
          </Callout>
        )}
      </section>

      <div className="grid min-h-0 flex-1 gap-3 overflow-y-auto xl:grid-cols-[12.5rem_minmax(0,1fr)] xl:items-start">
        <nav aria-label="Configuration sections" className="xl:sticky xl:top-2">
          <p className="mb-2 hidden px-1 text-2xs font-semibold tracking-[0.16em] text-muted-foreground xl:block">
            Sections
          </p>
          <ul className="flex flex-wrap gap-1.5 xl:grid xl:gap-0.5">
            {[...groups.entries()].map(([group, entries]) => {
              const m = groupMeta(group);
              const Icon = m.icon;
              return (
                <li key={group}>
                  <a
                    href={`#cfg-group-${group}`}
                    className="inline-flex h-8 w-full items-center gap-2 rounded-lg border border-border bg-card px-2.5 text-ui font-medium text-fg-2 shadow-card transition-colors hover:border-border-strong hover:text-foreground xl:border-transparent xl:bg-transparent xl:shadow-none xl:hover:bg-card"
                  >
                    <Icon className="size-3.5 shrink-0 text-fg-3" aria-hidden="true" />
                    <span className="truncate">{m.label}</span>
                    <span className="ml-auto font-mono text-2xs text-muted-foreground tabular-nums">
                      {entries.length}
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="grid min-w-0 gap-3">
          {[...groups.entries()].map(([group, entries]) => {
            const m = groupMeta(group);
            const stars = entries.filter((c) => c.requiresValueBeforeProd).length;
            return (
              <section
                key={group}
                id={`cfg-group-${group}`}
                className="overflow-hidden rounded-2xl border border-border bg-card shadow-card"
              >
                <div className="flex items-center gap-2 border-b border-border-subtle px-4 py-2.5">
                  <m.icon className="size-4 text-fg-3" aria-hidden="true" />
                  <h2 className="text-sm font-semibold text-foreground">{m.label}</h2>
                  <span className="text-xs text-muted-foreground">
                    {entries.length} key{entries.length === 1 ? '' : 's'}
                    {stars ? ` · ${stars} ★` : ''}
                  </span>
                </div>
                <div className="hidden grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_10.5rem_9.5rem] gap-4 bg-surface-muted px-4 py-2 text-2xs font-semibold tracking-[0.06em] text-muted-foreground lg:grid">
                  <span>Key · description</span>
                  <span>Value</span>
                  <span>Last change</span>
                  <span className="sr-only">Actions</span>
                </div>
                <ul className="divide-y divide-border-subtle">
                  {entries.map((c) => (
                    <li
                      key={c.key}
                      id={`cfg-${c.key}`}
                      className="grid scroll-mt-24 gap-2.5 px-5 py-3.5 target:bg-amber-50/60 sm:px-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_10.5rem_9.5rem] lg:gap-4"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs font-medium [overflow-wrap:anywhere] text-foreground">
                            <Key name={c.key} />
                          </span>
                          {c.requiresValueBeforeProd ? (
                            <Badge
                              variant="warning"
                              className="px-1.5 leading-4"
                              title="Required before production (launch gate)"
                            >
                              ★
                            </Badge>
                          ) : null}
                          <span className="rounded bg-muted px-1 text-2xs font-semibold text-muted-foreground">
                            {c.valueType}
                          </span>
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                          {plainDescription(c.description)}
                        </p>
                      </div>
                      <div className="min-w-0">
                        <ConfigValue entry={c} />
                      </div>
                      <div className="text-xs text-muted-foreground lg:pt-0.5 lg:whitespace-nowrap">
                        <span className="text-2xs font-semibold text-fg-3 lg:hidden">
                          Last change ·{' '}
                        </span>
                        {c.updatedAt ? formatDateTime(c.updatedAt) : 'default'}
                      </div>
                      <div className="min-w-0 lg:justify-self-end lg:has-[[data-editing]]:col-span-3 lg:has-[[data-editing]]:col-start-2 lg:has-[[data-editing]]:justify-self-stretch">
                        <ConfigRowActions entry={c} />
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
