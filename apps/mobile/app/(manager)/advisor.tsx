import {
  ApiClientError,
  type AdvisorTeamResponse,
  type AdvisorTeamRow,
  formatDate,
  formatDateTime,
  formatInr,
  type LeadStatusRow,
  REPORTING_SOURCE_LABELS,
} from '@kbs/shared';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text as RNText, View } from 'react-native';

import { LeadRow } from '@/components/lead-row';
import { PayoutStateBadge } from '@/components/status';
import { DistributionCard, humanize, MetricTile, userStatusTone } from '@/components/team';
import {
  AppBar,
  Appear,
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Icon,
  Muted,
  Screen,
  SectionHeader,
  SkeletonList,
  Text,
} from '@/components/ui';
import { api } from '@/lib/api';
import { colors } from '@/lib/theme';

interface RequestRow {
  id: string;
  publicRef: string;
  state: string;
  itemCount: number;
  /** Set by Admin's approval — null before it. */
  totalAmountInr: number | null;
  submittedAt: string;
  outstanding: string[];
}

/** F-315 (Manager mobile): one Advisor's leads, bank results and payout history. Read-only evidence, no score. */
export default function ManagerAdvisorScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  // hidden tab, stays mounted: keyed by id so nothing from the previous record is shown or submitted
  return <ManagerAdvisorView key={id} id={id} />;
}

function ManagerAdvisorView({ id }: { id: string }) {
  const [row, setRow] = useState<AdvisorTeamRow | null>(null);
  const [leads, setLeads] = useState<LeadStatusRow[]>([]);
  // F-822: every lead of the Advisor is reachable — 20 at a time, with the real total
  const [leadTotal, setLeadTotal] = useState(0);
  const [leadPage, setLeadPage] = useState(1);
  const [moreBusy, setMoreBusy] = useState(false);
  const [requests, setRequests] = useState<RequestRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [d, l, r] = await Promise.all([
        api.get<AdvisorTeamResponse>(`/dashboards/manager/advisors?advisorId=${id}`),
        api.get<LeadStatusRow[]>(`/leads?advisorId=${id}&pageSize=20`),
        api.get<RequestRow[]>(`/payouts/requests?advisorId=${id}&pageSize=20`),
      ]);
      setRow(d.data.rows[0] ?? null);
      setLeads(l.data);
      setLeadTotal(typeof l.meta.total === 'number' ? l.meta.total : l.data.length);
      setLeadPage(1);
      setRequests(r.data);
    } catch (e) {
      setError(e instanceof ApiClientError ? e.message : 'Could not load this Advisor.');
    } finally {
      setLoading(false);
      setLoaded(true);
    }
  }, [id]);
  const loadMoreLeads = useCallback(async () => {
    setMoreBusy(true);
    try {
      const next = leadPage + 1;
      const l = await api.get<LeadStatusRow[]>(`/leads?advisorId=${id}&pageSize=20&page=${next}`);
      setLeads((cur) => [...cur, ...l.data.filter((x) => !cur.some((c) => c.id === x.id))]);
      setLeadPage(next);
    } catch (e) {
      setError(e instanceof ApiClientError ? e.message : 'Could not load more leads.');
    } finally {
      setMoreBusy(false);
    }
  }, [id, leadPage]);
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );
  return (
    <Screen
      scroll
      refreshing={loading && loaded}
      onRefresh={() => void load()}
      header={<AppBar title={row?.user.fullName || 'Advisor'} />}
    >
      {error ? <ErrorState message={error} onRetry={() => void load()} /> : null}
      {!loaded ? <SkeletonList rows={4} /> : null}
      {row ? (
        <>
          <Appear>
            <View className="overflow-hidden rounded-2xl bg-white p-5">
              <View className="flex-row items-center gap-4">
                <Avatar name={row.user.fullName || '?'} size={48} />
                <View className="flex-1 gap-1">
                  <RNText numberOfLines={1} className="font-medium text-lg text-ink">
                    {row.user.fullName || '(onboarding)'}
                  </RNText>
                  <RNText numberOfLines={1} className="font-medium text-xs text-[#737373]">
                    {row.user.publicRef} · {row.user.mobileMasked ?? ''}
                  </RNText>
                  <View className="mt-1 self-start">
                    <Badge
                      label={humanize(row.user.status)}
                      variant={userStatusTone(row.user.status)}
                      dot
                      size="sm"
                    />
                  </View>
                </View>
              </View>
              <View className="mt-4 gap-2 rounded-lg bg-raised p-3">
                <View className="flex-row items-center gap-2">
                  <Icon name="git-network-outline" size={16} color={colors.subtle} />
                  <RNText className="flex-1 font-medium text-xs text-[#525252]">
                    {row.reporting
                      ? `${REPORTING_SOURCE_LABELS[row.reporting.source] ?? row.reporting.source}${row.reporting.agentCode ? ` ${row.reporting.agentCode}` : ''} since ${formatDate(row.reporting.since)}`
                      : 'No active reporting line'}
                  </RNText>
                </View>
                <View className="flex-row items-center gap-2">
                  <Icon name="calendar-outline" size={16} color={colors.subtle} />
                  <RNText className="font-medium text-xs text-[#525252]">
                    joined {formatDate(row.user.joinedAt)}
                  </RNText>
                </View>
              </View>
            </View>
          </Appear>

          <Appear index={1} className="gap-3">
            <SectionHeader title="Leads & payouts" />
            <View className="flex-row gap-3">
              <MetricTile className="flex-1" label="Leads created" m={row.leads.created} />
              <MetricTile className="flex-1" label="With bank status" m={row.leads.misMatched} />
            </View>
            <View className="flex-row gap-3">
              <MetricTile
                className="flex-1"
                label="Eligible events"
                m={row.payouts.eligible}
                money
              />
              <MetricTile
                className="flex-1"
                label="Available to claim"
                m={row.payouts.available}
                money
                tone="gold"
              />
            </View>
            <View className="flex-row gap-3">
              <MetricTile
                className="flex-1"
                label="Approved, unpaid"
                m={row.payouts.approvedUnpaid}
                money
              />
              <MetricTile className="flex-1" label="Paid events" m={row.payouts.paid} money />
            </View>
          </Appear>

          <Appear index={2} className="gap-3">
            <SectionHeader title="Bank results" />
            <DistributionCard title="Current stage" icon="layers-outline" d={row.stage} />
            <DistributionCard title="Final decision" icon="flag-outline" d={row.decision} />
            <DistributionCard title="Card activation" icon="card-outline" d={row.activation} />
            {row.bankReasons.top.length ? (
              <Card className="gap-2">
                <Text className="font-medium text-base">Bank reasons</Text>
                {row.bankReasons.top.map((r, i) => (
                  <View
                    key={r.value}
                    className={`flex-row items-start justify-between gap-3 py-1.5 ${i ? 'border-t border-line' : ''}`}
                  >
                    <Text className="flex-1 text-sm">{r.value}</Text>
                    <RNText className="font-normal text-sm text-[#737373] tabular-nums">
                      {r.count}
                    </RNText>
                  </View>
                ))}
              </Card>
            ) : null}
          </Appear>

          <Appear index={3} className="gap-3">
            <SectionHeader title={`Leads · ${leadTotal}`} />
            {leads.map((l) => (
              <LeadRow
                key={l.id}
                row={l}
                onPress={() => router.push({ pathname: '/(manager)/lead', params: { id: l.id } })}
              />
            ))}
            {leads.length === 0 ? (
              <EmptyState compact icon="document-text-outline" title="No leads yet" />
            ) : null}
            {leads.length < leadTotal ? (
              <Button
                variant="outline"
                size="sm"
                title={moreBusy ? 'Loading…' : `Show more leads (${leads.length} of ${leadTotal})`}
                disabled={moreBusy}
                onPress={() => void loadMoreLeads()}
              />
            ) : null}
          </Appear>

          <Appear index={4} className="gap-3">
            <SectionHeader title="Payout requests" />
            {requests.map((r) => (
              <Card
                key={r.id}
                accessibilityLabel={`Open payout request ${r.publicRef}`}
                onPress={() =>
                  router.push({ pathname: '/(manager)/payout-request', params: { id: r.id } })
                }
                className="gap-2"
              >
                <View className="flex-row items-center justify-between gap-2">
                  <RNText className="font-medium text-xl text-ink">
                    {r.totalAmountInr != null
                      ? formatInr(r.totalAmountInr)
                      : `${r.itemCount} card${r.itemCount === 1 ? '' : 's'}`}
                  </RNText>
                  <PayoutStateBadge state={r.state} />
                </View>
                <Muted className="text-xs">
                  {r.publicRef} · {r.itemCount} card event(s) · submitted{' '}
                  {formatDateTime(r.submittedAt)}
                </Muted>
                {r.outstanding.length ? (
                  <Badge
                    label={`Waiting: ${r.outstanding.join(' + ').toLowerCase()}`}
                    variant="warning"
                    icon="time-outline"
                  />
                ) : null}
              </Card>
            ))}
            {requests.length === 0 ? (
              <EmptyState compact icon="wallet-outline" title="No payout requests yet" />
            ) : null}
          </Appear>
        </>
      ) : null}
      {loaded && !row && !error ? (
        <EmptyState
          icon="person-outline"
          title="Advisor not found"
          body="This Advisor is not in your Advisor list."
        />
      ) : null}
    </Screen>
  );
}
