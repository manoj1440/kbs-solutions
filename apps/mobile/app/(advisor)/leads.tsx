import {
  ApiClientError,
  FILTER_AWAITING,
  FILTER_NOT_REPORTED,
  formatDateTime,
  type LeadFilterOptions,
  type LeadStatusRow,
  LEAD_SORTS,
  MIS_FRESHNESS,
} from '@kbs/shared';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import {
  FlatList,
  Pressable,
  Text as RNText,
  RefreshControl,
  ScrollView,
  View,
} from 'react-native';

import { ChipGroup, PillButton } from '@/components/advisor/parts';
import { LeadRow } from '@/components/lead-row';
import {
  Appear,
  BottomSheet,
  Button,
  Chip,
  EmptyState,
  ErrorState,
  ErrorText,
  Icon,
  Input,
  Muted,
  PressableScale,
  Screen,
  SkeletonList,
} from '@/components/ui';
import { api } from '@/lib/api';
import { colors } from '@/lib/theme';
import { withBank } from '@/lib/cards';

interface Draft {
  id: string;
  step: string;
  card: { name: string; bank: { code?: string; displayName: string } } | null;
  customer: string | null;
  expiresAt: string;
}

interface Filters {
  bankId?: string;
  cardId?: string;
  stage?: string;
  decision?: string;
  activation?: string;
  misFreshness?: (typeof MIS_FRESHNESS)[number];
  actionable?: 'true' | 'false';
  sort: (typeof LEAD_SORTS)[number];
}
const SORT_LABEL: Record<(typeof LEAD_SORTS)[number], string> = {
  createdAt_desc: 'Newest',
  createdAt_asc: 'Oldest',
  lastMatchedAt_desc: 'Latest update',
  lastMatchedAt_asc: 'Oldest update',
  customer_asc: 'A→Z',
};
const FRESH_LABEL: Record<(typeof MIS_FRESHNESS)[number], string> = {
  never: 'No update yet',
  recent: 'Last 7 days',
  older7d: '> 7 days',
  older30d: '> 30 days',
};
const DEFAULT_FILTERS: Filters = { sort: 'createdAt_desc' };
const countActive = (f: Filters) =>
  Object.entries(f).filter(([k, v]) => k !== 'sort' && v).length +
  (f.sort !== 'createdAt_desc' ? 1 : 0);

/** F-408 My Leads: search by name / mobile / reference, filter sheet (issuer, card, stage, decision, activation, last update, actionable), sort. */
export default function Leads() {
  const [rows, setRows] = useState<LeadStatusRow[]>([]);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [q, setQ] = useState('');
  const [f, setF] = useState<Filters>(DEFAULT_FILTERS);
  const [draftF, setDraftF] = useState<Filters>(DEFAULT_FILTERS);
  const [options, setOptions] = useState<LeadFilterOptions | null>(null);
  const [sheet, setSheet] = useState(false);
  const [total, setTotal] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const activeCount = countActive(f);
  const params = new URLSearchParams({ pageSize: '100', own: '1' }); // own leads only (a Manager's default scope is their team too)
  if (q.trim()) params.set('q', q.trim());
  for (const [k, v] of Object.entries(f)) if (v) params.set(k, v);
  const query = params.toString();
  /** Filters the rows on screen belong to; anything else shows placeholders until its own rows arrive (F-827). */
  const [shown, setShown] = useState<string | null>(null);
  const ready = shown === query;
  const latest = useRef(0);
  const load = useCallback(async () => {
    const request = ++latest.current;
    setLoading(true);
    setError(null);
    try {
      const [l, d, o] = await Promise.all([
        api.get<LeadStatusRow[]>(`/leads?${query}`),
        api.get<Draft[]>('/leads/drafts'),
        api.get<LeadFilterOptions>('/leads/filters?own=1'),
      ]);
      if (request !== latest.current) return; // a newer filter or search is on its way
      setRows(l.data);
      setTotal(typeof l.meta.total === 'number' ? l.meta.total : l.data.length);
      setDrafts(d.data);
      setOptions(o.data);
      setShown(query);
    } catch (e) {
      if (request !== latest.current) return;
      setError(e instanceof ApiClientError ? e.message : 'Could not load leads.');
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }, [query]);
  /** Quick chips and the sheet both toggle the same existing filter fields. */
  const toggleIn = <K extends keyof Filters>(
    set: (fn: (p: Filters) => Filters) => void,
    k: K,
    v: Filters[K],
  ) => set((prev) => ({ ...prev, [k]: prev[k] === v ? undefined : v }));
  const toggle = <K extends keyof Filters>(k: K, v: Filters[K]) => toggleIn(setDraftF, k, v);
  const quick = <K extends keyof Filters>(k: K, v: Filters[K]) => toggleIn(setF, k, v);
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );
  const openSheet = () => {
    setDraftF(f);
    setSheet(true);
  };

  const header = (
    <View className="gap-3 px-4 pb-3 pt-1">
      <View className="min-h-12 flex-row items-center justify-between gap-3">
        <RNText accessibilityRole="header" className="flex-1 font-medium text-xl text-ink">
          My leads
        </RNText>
        {total !== null && ready ? (
          <Muted className="tabular-nums">
            {`${total}${activeCount || q ? ' match' : total === 1 ? ' lead' : ' leads'}`}
          </Muted>
        ) : null}
        <PillButton
          icon="options-outline"
          label="Filters"
          count={activeCount}
          onPress={openSheet}
        />
      </View>
      <Input
        icon="search"
        placeholder="Search name, mobile or reference"
        value={q}
        onChangeText={setQ}
        onSubmitEditing={() => void load()}
        returnKeyType="search"
        right={
          q ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear search"
              hitSlop={10}
              onPress={() => setQ('')}
            >
              <Icon name="close-circle" size={18} color={colors.subtle} />
            </Pressable>
          ) : null
        }
      />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="gap-2 px-4"
        className="-mx-4"
      >
        <Chip
          label="All"
          icon="albums-outline"
          active={activeCount === 0}
          onPress={() => setF(DEFAULT_FILTERS)}
        />
        <Chip
          label="Needs my action"
          icon="flash-outline"
          active={f.actionable === 'true'}
          onPress={() => quick('actionable', 'true')}
        />
        <Chip
          label="Awaiting bank update"
          icon="hourglass-outline"
          active={f.misFreshness === 'never'}
          onPress={() => quick('misFreshness', 'never')}
        />
        <Chip
          label="Updated in last 7 days"
          icon="sync-outline"
          active={f.misFreshness === 'recent'}
          onPress={() => quick('misFreshness', 'recent')}
        />
      </ScrollView>
    </View>
  );

  const draftsBlock = drafts.length ? (
    <View className="mb-1 gap-2.5">
      <View className="flex-row items-center justify-between">
        <RNText accessibilityRole="header" className="font-medium text-base text-ink">
          Continue where you left off
        </RNText>
        <Muted className="text-xs">
          {drafts.length} draft{drafts.length === 1 ? '' : 's'}
        </Muted>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="gap-3 px-4 pb-2"
        className="-mx-4"
      >
        {drafts.map((d, i) => (
          <Appear key={d.id} index={i}>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={`Resume draft for ${d.customer ?? 'customer not entered'}`}
              onPress={() =>
                router.push({ pathname: '/(advisor)/lead-new', params: { draftId: d.id } })
              }
              className="w-64 rounded-2xl bg-white p-4"
            >
              <View className="flex-row items-center justify-between">
                <View className="flex-row items-center gap-1.5 rounded-md bg-raised px-2 py-1">
                  <Icon name="create-outline" size={16} color={colors.subtle} />
                  <RNText className="font-normal text-xs text-[#525252]">
                    Draft · {d.step.toLowerCase()}
                  </RNText>
                </View>
                <Icon name="chevron-forward" size={16} color={colors.subtle} />
              </View>
              <RNText numberOfLines={1} className="mt-3 font-medium text-base text-ink">
                {d.customer ?? 'Customer not entered'}
              </RNText>
              <RNText numberOfLines={1} className="font-normal text-sm text-[#525252]">
                {withBank(d.card?.bank, d.card?.name ?? '')}
              </RNText>
              <View className="mt-3 flex-row items-center gap-1.5">
                <Icon name="time-outline" size={16} color={colors.subtle} />
                <RNText className="font-normal text-xs text-[#737373] tabular-nums">
                  Resume · expires {formatDateTime(d.expiresAt)}
                </RNText>
              </View>
            </PressableScale>
          </Appear>
        ))}
      </ScrollView>
      <RNText accessibilityRole="header" className="mt-2 font-medium text-base text-ink">
        Submitted leads
      </RNText>
    </View>
  ) : null;

  return (
    <Screen padded={false} header={header}>
      <FlatList
        data={ready ? rows : []}
        keyExtractor={(r) => r.id}
        contentContainerClassName="gap-3 px-4 pb-10"
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={loading && ready}
            onRefresh={() => void load()}
            tintColor={colors.brand}
            colors={[colors.brand]}
          />
        }
        ListHeaderComponent={
          <>
            {error && ready ? (
              <View className="mb-3">
                <ErrorText>{error}</ErrorText>
              </View>
            ) : null}
            {draftsBlock}
          </>
        }
        ListEmptyComponent={
          !ready ? (
            error && !loading ? (
              <ErrorState message={error} onRetry={() => void load()} />
            ) : (
              <SkeletonList rows={4} />
            )
          ) : activeCount || q ? (
            <EmptyState
              icon="funnel-outline"
              title="No leads match these filters"
              body="Clear the search or filters to see all your leads."
              action="Clear search & filters"
              onAction={() => {
                setQ('');
                setF(DEFAULT_FILTERS);
              }}
            />
          ) : (
            <EmptyState
              icon="document-text-outline"
              title="No leads yet"
              body="Pick a card on Home and create a lead for your customer."
              action="Browse cards"
              onAction={() => router.push('/(advisor)/cards' as never)}
            />
          )
        }
        renderItem={({ item, index }) => (
          <Appear index={index}>
            <LeadRow
              row={item}
              onPress={() => router.push({ pathname: '/(advisor)/lead', params: { id: item.id } })}
            />
          </Appear>
        )}
      />

      <BottomSheet
        open={sheet}
        onClose={() => setSheet(false)}
        title="Filter & sort"
        footer={
          <>
            <Button
              title="Clear"
              variant="outline"
              className="flex-1"
              onPress={() => {
                setDraftF(DEFAULT_FILTERS);
                setF(DEFAULT_FILTERS);
                setSheet(false);
              }}
            />
            <Button
              title={countActive(draftF) ? `Apply (${countActive(draftF)})` : 'Apply'}
              className="flex-[2]"
              onPress={() => {
                setF(draftF);
                setSheet(false);
              }}
            />
          </>
        }
      >
        <View className="gap-5" testID="filter-sheet">
          <ChipGroup label="Sort">
            {LEAD_SORTS.map((s) => (
              <Chip
                key={s}
                label={SORT_LABEL[s]}
                active={draftF.sort === s}
                onPress={() => setDraftF((p) => ({ ...p, sort: s }))}
              />
            ))}
          </ChipGroup>
          <ChipGroup label="Last update">
            {MIS_FRESHNESS.map((m) => (
              <Chip
                key={m}
                label={FRESH_LABEL[m]}
                active={draftF.misFreshness === m}
                onPress={() => toggle('misFreshness', m)}
              />
            ))}
          </ChipGroup>
          <ChipGroup label="Actionable" wrap>
            <Chip
              label="Needs my action"
              active={draftF.actionable === 'true'}
              onPress={() => toggle('actionable', 'true')}
            />
            <Chip
              label="Nothing pending"
              active={draftF.actionable === 'false'}
              onPress={() => toggle('actionable', 'false')}
            />
          </ChipGroup>
          {options ? (
            <>
              {options.banks.length > 1 ? (
                <ChipGroup label="Issuer">
                  {options.banks.map((b) => (
                    <Chip
                      key={b.id}
                      label={b.displayName}
                      active={draftF.bankId === b.id}
                      onPress={() => toggle('bankId', b.id)}
                    />
                  ))}
                </ChipGroup>
              ) : null}
              {options.cards.length > 1 ? (
                <ChipGroup label="Card">
                  {options.cards.map((c) => (
                    <Chip
                      key={c.id}
                      label={c.name}
                      active={draftF.cardId === c.id}
                      onPress={() => toggle('cardId', c.id)}
                    />
                  ))}
                </ChipGroup>
              ) : null}
              {(
                [
                  ['stage', 'Stage', options.stages],
                  ['decision', 'Decision', options.decisions],
                  ['activation', 'Activation', options.activations],
                ] as const
              ).map(([k, label, values]) => (
                <ChipGroup key={k} label={label}>
                  <Chip
                    label="Awaiting bank update"
                    active={draftF[k] === FILTER_AWAITING}
                    onPress={() => toggle(k, FILTER_AWAITING)}
                  />
                  <Chip
                    label="Not reported"
                    active={draftF[k] === FILTER_NOT_REPORTED}
                    onPress={() => toggle(k, FILTER_NOT_REPORTED)}
                  />
                  {values.map((v) => (
                    <Chip key={v} label={v} active={draftF[k] === v} onPress={() => toggle(k, v)} />
                  ))}
                </ChipGroup>
              ))}
            </>
          ) : null}
          <View className="flex-row items-start gap-2 rounded-lg bg-[#F1ECFB] p-3">
            <Icon name="business-outline" size={16} color="#5B2BA8" style={{ marginTop: 1 }} />
            <Muted className="flex-1 text-xs text-[#4A3A6B]">
              Status values are exactly what the bank reported; there is no fixed list.
            </Muted>
          </View>
        </View>
      </BottomSheet>
    </Screen>
  );
}
