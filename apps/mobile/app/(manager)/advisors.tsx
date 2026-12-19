import {
  ApiClientError,
  type AdvisorTeamResponse,
  type AdvisorTeamRow,
  formatInr,
  REPORTING_SOURCE_LABELS,
} from '@kbs/shared';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, RefreshControl, Text as RNText, View } from 'react-native';

import { humanize, userStatusTone } from '@/components/team';
import {
  AppBar,
  Appear,
  Avatar,
  Badge,
  Card,
  EmptyState,
  ErrorState,
  Icon,
  Muted,
  Screen,
  SkeletonList,
  Text,
} from '@/components/ui';
import { api } from '@/lib/api';
import { colors } from '@/lib/theme';

function Mini({ label, value, amount }: { label: string; value: number; amount?: number }) {
  return (
    <View className="flex-1">
      <RNText numberOfLines={1} className="font-normal text-xs text-[#737373]">
        {label}
      </RNText>
      <RNText className="font-medium text-base text-ink tabular-nums">{value}</RNText>
      {amount !== undefined ? (
        <RNText
          numberOfLines={1}
          adjustsFontSizeToFit
          className="font-normal text-xs text-[#525252] tabular-nums"
        >
          {formatInr(amount)}
        </RNText>
      ) : null}
    </View>
  );
}

function AdvisorCard({ r, index }: { r: AdvisorTeamRow; index: number }) {
  const name = r.user.fullName || '(onboarding)';
  return (
    <Appear index={index}>
      <Card
        accessibilityLabel={`Open ${r.user.fullName}`}
        onPress={() => router.push({ pathname: '/(manager)/advisor', params: { id: r.user.id } })}
        className="gap-3"
      >
        <View className="flex-row items-center gap-3">
          <Avatar name={r.user.fullName || '?'} size={40} />
          <View className="flex-1">
            <Text numberOfLines={1} className="font-medium text-base">
              {name}
            </Text>
            <Muted numberOfLines={1} className="text-xs">
              {r.reporting
                ? `${REPORTING_SOURCE_LABELS[r.reporting.source] ?? r.reporting.source}${r.reporting.agentCode ? ` ${r.reporting.agentCode}` : ''}`
                : 'No active reporting line'}
            </Muted>
          </View>
          <Badge
            label={humanize(r.user.status)}
            variant={userStatusTone(r.user.status)}
            dot
            size="sm"
          />
          <Icon name="chevron-forward" size={16} color={colors.subtle} />
        </View>
        <View className="flex-row gap-3 border-t border-line pt-3">
          <Mini label="Leads" value={r.leads.created.value} />
          <Mini label="With bank status" value={r.leads.misMatched.value} />
          <Mini label="Awaiting bank" value={r.leads.awaitingMis.value} />
        </View>
        <View className="flex-row gap-3 border-t border-line pt-3">
          <Mini
            label="Eligible"
            value={r.payouts.eligible.value}
            amount={r.payouts.eligible.amountInr ?? 0}
          />
          <Mini
            label="Approved, unpaid"
            value={r.payouts.approvedUnpaid.value}
            amount={r.payouts.approvedUnpaid.amountInr}
          />
          <Mini label="Paid" value={r.payouts.paid.value} amount={r.payouts.paid.amountInr ?? 0} />
        </View>
        {r.awaitingManagerApproval ? (
          <Badge
            label={`${r.awaitingManagerApproval} request${r.awaitingManagerApproval === 1 ? '' : 's'} awaiting Manager`}
            variant="warning"
            icon="time-outline"
          />
        ) : null}
      </Card>
    </Appear>
  );
}

/** F-315 (Manager mobile): Advisors reporting to me with leads, bank results and payout position — same API as web. */
export default function ManagerAdvisors() {
  const [rows, setRows] = useState<AdvisorTeamRow[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await api.get<AdvisorTeamResponse>('/dashboards/manager/advisors');
      setRows(r.data.rows);
      setNote(r.data.meta.note);
    } catch (e) {
      setError(e instanceof ApiClientError ? e.message : 'Could not load your Advisors.');
    } finally {
      setLoading(false);
      setLoaded(true);
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );
  return (
    <Screen
      padded={false}
      header={
        <AppBar
          back={false}
          large
          title="Advisors"
          subtitle={`${loaded ? `${rows.length} reporting to you` : 'Your Advisor team'}`}
        />
      }
    >
      <FlatList
        data={loaded ? rows : []}
        keyExtractor={(r) => r.user.id}
        contentContainerClassName="gap-3 px-4 pb-10 pt-1"
        refreshControl={
          <RefreshControl
            refreshing={loading && loaded}
            onRefresh={() => void load()}
            tintColor={colors.brand}
            colors={[colors.brand]}
          />
        }
        ListHeaderComponent={
          <View className="gap-3">
            <Muted className="px-1 text-xs text-[#737373]">
              {note ?? 'Leads, bank results and payouts for Advisors reporting to you'}
            </Muted>
            {error ? <ErrorState message={error} onRetry={() => void load()} /> : null}
            {!loaded ? <SkeletonList rows={3} /> : null}
          </View>
        }
        ListEmptyComponent={
          loaded && !error ? (
            <EmptyState
              icon="briefcase-outline"
              title="No Advisors report to you yet"
              body="Advisors join your team when they apply one of your Agent Codes."
            />
          ) : null
        }
        renderItem={({ item, index }) => <AdvisorCard r={item} index={index} />}
      />
    </Screen>
  );
}
