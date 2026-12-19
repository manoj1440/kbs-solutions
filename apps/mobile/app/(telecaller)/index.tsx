import {
  ApiClientError,
  type CallingQueueRow,
  type CallOutcome,
  formatDateTime,
  OUTCOME_LABELS,
  type QueueTab,
} from '@kbs/shared';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { FlatList, RefreshControl, Text as RNText, View } from 'react-native';

import { humanize } from '@/components/team';
import {
  Appear,
  Avatar,
  Badge,
  Card,
  EmptyState,
  ErrorState,
  HeroHeader,
  Icon,
  IconButton,
  type IconName,
  Input,
  Muted,
  PressableScale,
  Screen,
  Segmented,
  SkeletonList,
  Text,
  HeroCard,
} from '@/components/ui';
import { todayLabel } from '@/components/today';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { colors } from '@/lib/theme';

const PAGE_SIZE = 100;
type Counts = { active: number; followups: number; dueNow: number; hidden: number };
const TABS: { key: QueueTab; label: string }[] = [
  { key: 'active', label: 'Queue' },
  { key: 'followups', label: 'Follow-ups' },
  { key: 'hidden', label: 'History' },
];

const STATUS_VARIANT: Record<
  string,
  'default' | 'secondary' | 'success' | 'warning' | 'destructive' | 'info' | 'unknown'
> = {
  UNTOUCHED: 'secondary',
  FOLLOW_UP: 'warning',
  INTERESTED: 'info',
  LINK_SHARED: 'success',
  DECLINED: 'unknown',
  COMPLETED: 'success',
  UNREACHABLE: 'unknown',
};

const EMPTY: Record<QueueTab, { icon: IconName; title: string; body: string }> = {
  active: {
    icon: 'call-outline',
    title: 'No customers in your queue',
    body: 'New customers appear here when the Admin allocates a calling list to you.',
  },
  followups: {
    icon: 'alarm-outline',
    title: 'No follow-ups scheduled',
    body: 'Outcomes marked "follow-up" show here with their due time.',
  },
  hidden: {
    icon: 'archive-outline',
    title: 'No history yet',
    body: 'Declined, completed and suppressed customers move here — read-only, with the full trail.',
  },
};

function RecordCard({ item, now, index }: { item: CallingQueueRow; now: number; index: number }) {
  const due = item.nextFollowUpAt ? new Date(item.nextFollowUpAt).getTime() : null;
  const dueNow = due !== null && due <= now;
  return (
    <Appear index={index}>
      <Card
        accessibilityLabel={`Open ${item.fullName}${dueNow ? ', follow-up due now' : ''}`}
        onPress={() => router.push({ pathname: '/(telecaller)/record', params: { id: item.id } })}
        className={`gap-3 ${dueNow ? 'border-[#F5C2BE]' : ''}`}
      >
        {dueNow ? (
          <View className="absolute bottom-3 left-0 top-3 w-1 rounded-r-sm bg-[#B42318]" />
        ) : null}
        <View className="flex-row items-center gap-3">
          <Avatar name={item.fullName} size={40} />
          <View className="flex-1">
            <Text numberOfLines={1} className="font-medium text-base">
              {item.fullName}
            </Text>
            <Muted numberOfLines={1} className="text-xs">
              {item.mobileMasked}
            </Muted>
          </View>
          <View
            className={`h-10 w-10 items-center justify-center rounded-lg ${item.suppressed || item.hiddenAt ? 'bg-raised' : 'bg-[#E6F4F2]'}`}
          >
            <Icon
              name="call-outline"
              size={18}
              color={item.suppressed || item.hiddenAt ? colors.subtle : colors.success}
            />
          </View>
        </View>
        <View className="flex-row flex-wrap items-center gap-2">
          <Badge
            label={humanize(item.interactionStatus)}
            variant={STATUS_VARIANT[item.interactionStatus] ?? 'secondary'}
            dot
            size="sm"
          />
          <View className="flex-row items-center gap-1">
            <Icon name="location-outline" size={16} color={colors.subtle} />
            <Muted numberOfLines={1} className="text-xs">
              {item.pincode} · {item.location}
            </Muted>
          </View>
        </View>
        {due !== null ? (
          <Badge
            label={`${dueNow ? 'Due now' : 'Follow up'} · ${formatDateTime(item.nextFollowUpAt)}`}
            variant={dueNow ? 'destructive' : 'warning'}
            icon="alarm-outline"
            solid={dueNow}
          />
        ) : null}
        {item.lastOutcome ? (
          <View className="flex-row items-start gap-2 rounded-lg bg-raised px-3 py-2">
            <Icon name="chatbubble-ellipses-outline" size={16} color={colors.subtle} />
            <Muted numberOfLines={2} className="flex-1 text-xs">
              Last:{' '}
              {OUTCOME_LABELS[item.lastOutcome.outcome as CallOutcome] ?? item.lastOutcome.outcome}
              {item.lastOutcome.remarks ? ` — ${item.lastOutcome.remarks}` : ''}
            </Muted>
          </View>
        ) : null}
        {item.suppressed ? (
          <Badge label="Do not contact" variant="destructive" icon="hand-left-outline" />
        ) : null}
        {item.hiddenAt ? (
          <Muted className="text-xs">
            Hidden {formatDateTime(item.hiddenAt)} · {item.hiddenReason ?? ''}
          </Muted>
        ) : null}
      </Card>
    </Appear>
  );
}

/** F-307: My Calling Queue — active / follow-ups / history(hidden). Mobiles are masked; capture is blocked by the route policy (F-302). */
export default function TelecallerHome() {
  const { user } = useSession();
  const [tab, setTab] = useState<QueueTab>('active');
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<CallingQueueRow[]>([]);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(0);
  const params = new URLSearchParams({ tab, pageSize: String(PAGE_SIZE) });
  if (search.trim()) params.set('search', search.trim());
  const query = params.toString();
  /** Tab and search the rows on screen belong to; anything else shows placeholders until its own rows arrive (F-827). */
  const [shown, setShown] = useState<string | null>(null);

  // Pages shown so far. Every load fetches all of them again: customers leave the list as they are worked, so asking only
  // for the next page would skip some.
  const pages = useRef(1);
  const total = useRef(0);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const request = ++latest.current;
    setLoading(true);
    setError(null);
    try {
      const results = await Promise.all(
        Array.from({ length: pages.current }, (_, i) =>
          api.get<CallingQueueRow[]>(`/calling/queue?${query}&page=${i + 1}`),
        ),
      );
      if (request !== latest.current) return; // a newer load (other tab or search) is on its way
      setRows([...new Map(results.flatMap((r) => r.data).map((row) => [row.id, row])).values()]);
      const meta = results[0]?.meta as { counts?: Counts; total?: number } | undefined;
      total.current = meta?.total ?? 0;
      if (meta?.counts) setCounts(meta.counts);
      setNow(Date.now());
      setShown(query);
    } catch (e) {
      if (request !== latest.current) return;
      setError(
        e instanceof ApiClientError
          ? e.message
          : 'Could not load your queue. Check your connection and pull to refresh.',
      );
    } finally {
      if (request === latest.current) {
        setLoading(false);
      }
    }
  }, [query]);

  const loadMore = () => {
    if (loading || pages.current * PAGE_SIZE >= total.current) return;
    pages.current += 1;
    void load();
  };

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const ready = shown === query;
  const empty = EMPTY[tab];

  return (
    <Screen inset="none" statusBar="dark" padded={false} className="pt-0">
      <FlatList
        data={ready ? rows : []}
        keyExtractor={(r) => r.id}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerClassName="gap-3 pb-10"
        onEndReached={loadMore}
        onEndReachedThreshold={1}
        refreshControl={
          <RefreshControl
            refreshing={loading && ready}
            onRefresh={() => void load()}
            tintColor={colors.brand}
            colors={[colors.brand]}
          />
        }
        ListHeaderComponent={
          <View className="gap-4">
            <HeroHeader className="pb-5">
              <View className="flex-row items-center justify-between">
                <PressableScale
                  accessibilityLabel="Open profile"
                  onPress={() => router.push('/(telecaller)/profile' as never)}
                  className="flex-1 flex-row items-center gap-3"
                >
                  <Avatar name={user?.fullName || 'Telecaller'} size={40} />
                  <View className="flex-1">
                    <RNText numberOfLines={1} className="font-medium text-xl text-ink">
                      Calling queue
                    </RNText>
                    <RNText className="font-normal text-sm text-[#737373]">{todayLabel()}</RNText>
                  </View>
                </PressableScale>
                <IconButton
                  icon="notifications-outline"
                  label="Notifications"
                  onPress={() => router.push('/(telecaller)/notifications' as never)}
                />
              </View>
              <HeroCard className="mt-5">
                <View className="flex-row items-end justify-between">
                  <View>
                    <RNText className="font-normal text-md text-white/70">
                      Follow-ups due now
                    </RNText>
                    <RNText
                      accessibilityLabel={`${counts?.dueNow ?? 0} follow-ups due now`}
                      className="mt-1 font-semibold text-3xl text-white tabular-nums"
                    >
                      {counts ? counts.dueNow : '–'}
                    </RNText>
                  </View>
                  {counts?.dueNow ? (
                    <PressableScale
                      accessibilityLabel="Show follow-ups"
                      onPress={() => {
                        pages.current = 1;
                        setTab('followups');
                      }}
                      className="mb-1 h-12 flex-row items-center gap-2 rounded-lg bg-gold px-5"
                    >
                      <Icon name="call" size={18} color="#fff" />
                      <RNText className="font-medium text-base text-white">Call back now</RNText>
                    </PressableScale>
                  ) : (
                    <View className="mb-2 flex-row items-center gap-1.5">
                      <View className="h-1.5 w-1.5 rounded-full bg-[#5EEAD4]" />
                      <RNText className="font-normal text-sm text-white/80">Nothing overdue</RNText>
                    </View>
                  )}
                </View>
                {counts ? (
                  <RNText className="mt-4 border-t border-white/15 pt-4 font-normal text-sm text-white/70 tabular-nums">
                    {counts.active} in your queue · {counts.followups} follow-up
                    {counts.followups === 1 ? '' : 's'} scheduled
                  </RNText>
                ) : null}
              </HeroCard>
            </HeroHeader>
            <View className="gap-3 px-4">
              <Segmented<QueueTab>
                options={TABS.map((t) => ({
                  key: t.key,
                  label: t.label,
                  count: counts
                    ? t.key === 'active'
                      ? counts.active
                      : t.key === 'followups'
                        ? counts.followups
                        : counts.hidden
                    : undefined,
                }))}
                value={tab}
                onChange={(t) => {
                  pages.current = 1;
                  setTab(t);
                }}
              />
              <Input
                icon="search"
                placeholder="Search name, pincode or city"
                value={search}
                onChangeText={(t) => {
                  pages.current = 1;
                  setSearch(t);
                }}
                onSubmitEditing={() => void load()}
                returnKeyType="search"
              />
              {error ? <ErrorState message={error} onRetry={() => void load()} /> : null}
              {!ready && !(error && !loading) ? <SkeletonList rows={3} /> : null}
            </View>
          </View>
        }
        ListEmptyComponent={
          ready && !error ? (
            <View className="px-4">
              <EmptyState icon={empty.icon} title={empty.title} body={empty.body} />
            </View>
          ) : null
        }
        renderItem={({ item, index }) => (
          <View className="px-4">
            <RecordCard item={item} now={now} index={index} />
          </View>
        )}
      />
    </Screen>
  );
}
