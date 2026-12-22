import { ApiClientError, formatDateTime, formatInr } from '@kbs/shared';
import { useFocusEffect } from 'expo-router';
import { type ReactNode, useCallback, useState } from 'react';
import { AppState, Text as RNText, View } from 'react-native';

import { PayoutStateBadge } from '@/components/status';
import {
  AppBar,
  Appear,
  Badge,
  Button,
  Callout,
  Card,
  ErrorState,
  ErrorText,
  Icon,
  IconCircle,
  Input,
  KeyValue,
  Muted,
  Screen,
  SectionHeader,
  Skeleton,
  Text,
} from '@/components/ui';
import { api } from '@/lib/api';
import { colors, shadow } from '@/lib/theme';
import { withBank } from '@/lib/cards';

export interface PayoutRequestDto {
  id: string;
  publicRef: string;
  state: string;
  advisor: { id: string; fullName: string };
  managerApprover: { id: string; fullName: string } | null;
  /** false = requested by a Manager for themselves: the Admin alone approves (F-823, F-825). */
  managerStepRequired?: boolean;
  itemCount: number;
  /** Set by Admin's approval; null until then (and for the Advisor until paid). */
  totalAmountInr: number | null;
  submittedAt: string;
  cancelReason: string | null;
  approvals: {
    manager: Approval | null;
    admin: Approval | null;
    outstanding: string[];
    order: string;
  };
  me: { role: 'MANAGER' | 'ADMIN' | null; canApprove: boolean; canCancel: boolean };
  items: {
    id: string;
    entitlementId: string;
    amountSnapshotInr: number;
    entitlementState: string;
    warnings: string[];
    lead: { id: string; publicRef: string; customerFullName: string };
    kind?: string;
    sourceAdvisor?: { id: string; fullName: string } | null;
    bank: { code: string; displayName: string };
    card: string;
    triggerField: string;
    triggerFieldValue: string;
    rule: { name: string; version: number } | null;
    eligibleAt: string;
    priorRequests: { id: string; publicRef: string; state: string; submittedAt: string }[];
  }[];
  /** Advisor-safe receipt (masked reference, no proof/operator) — REQ-18 §18.2. */
  receipt: {
    state: string;
    paidAt: string;
    amountInr: number;
    transferReferenceMasked: string | null;
    method: string | null;
  } | null;
  /** Full entry for Manager/Admin; null for the Advisor. */
  payment: { paidAt: string; amountInr: number; transferReference: string; state: string } | null;
  paidAt: string | null;
}

const RECEIPT_LABEL: Record<string, string> = {
  VERIFIED: 'Paid',
  PROOF_PENDING: 'Payment recorded — receipt being finalised',
  RECORDED: 'Payment recorded',
  EXCEPTION: 'Payment under review by KBS',
};
interface Approval {
  by: { id: string; fullName: string; role: string };
  decision: string;
  reason: string | null;
  at: string;
}

/**
 * F-603/F-604 — the payout request screen (Advisor and Manager): itemised request with the bank's activation value, the two approval rows,
 * payment status, and the actions the viewer may take. Others decide while it is open: pull to refresh, and reload on return to the app.
 */
export function PayoutRequestScreen({ id }: { id: string }) {
  // hidden tab, stays mounted: keyed by id so nothing from the previous request is shown or submitted
  return <PayoutRequestView key={id} id={id} />;
}

function PayoutRequestView({ id }: { id: string }) {
  const [r, setR] = useState<PayoutRequestDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async () => {
    try {
      setR((await api.get<PayoutRequestDto>(`/payouts/requests/${id}`)).data);
      setError(null);
    } catch (e) {
      setError(e instanceof ApiClientError ? e.message : 'Could not load the request.');
    }
  }, [id]);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      setReason('');
      await load();
    } catch (e) {
      setError(e instanceof ApiClientError ? e.message : 'Request failed.');
    } finally {
      setBusy(false);
    }
  };
  // the screens are hidden tabs that stay mounted: reload on every visit so a decision made elsewhere shows
  useFocusEffect(
    useCallback(() => {
      void load();
      const sub = AppState.addEventListener('change', (s) => {
        if (s === 'active') void load();
      });
      return () => sub.remove();
    }, [load]),
  );
  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };
  const screen = (body: ReactNode) => (
    <Screen
      scroll
      header={<AppBar title="Payout request" />}
      refreshing={refreshing}
      onRefresh={() => void refresh()}
    >
      {body}
    </Screen>
  );
  if (!r) {
    if (error) return screen(<ErrorState message={error} onRetry={() => void load()} />);
    return screen(
      <View accessibilityLabel="Loading" className="gap-4">
        <Skeleton className="h-44 w-full rounded-xl" />
        <Skeleton className="h-32 w-full rounded-xl" />
        <Skeleton className="h-40 w-full rounded-xl" />
      </View>,
    );
  }
  const row = (label: string, a: Approval | null, pending: boolean, last?: boolean) => (
    <View className={`flex-row items-start gap-3 py-3 ${last ? '' : 'border-b border-line'}`}>
      <IconCircle
        icon={
          a ? (a.decision === 'APPROVED' ? 'checkmark-circle' : 'close-circle') : 'time-outline'
        }
        tone={
          a
            ? a.decision === 'APPROVED'
              ? 'success'
              : 'destructive'
            : pending
              ? 'warning'
              : 'unknown'
        }
        size={36}
      />
      <View className="flex-1 gap-0.5">
        <Text className="font-medium text-md">{label}</Text>
        {a ? (
          <>
            <Muted className="text-xs">
              {a.by.fullName} · {formatDateTime(a.at)}
            </Muted>
            {a.reason ? <Muted className="text-xs text-[#737373]">“{a.reason}”</Muted> : null}
          </>
        ) : null}
      </View>
      {a ? (
        <Badge
          label={a.decision === 'APPROVED' ? 'Approved' : 'Rejected'}
          variant={a.decision === 'APPROVED' ? 'success' : 'destructive'}
          dot
        />
      ) : (
        <Badge
          label={pending ? 'Pending' : '—'}
          variant={pending ? 'warning' : 'unknown'}
          dot={pending}
        />
      )}
    </View>
  );
  return screen(
    <View className="gap-4">
      <Appear>
        <View className="rounded-2xl bg-white p-5" style={shadow.sm}>
          <View className="flex-row items-center justify-between gap-2">
            <RNText selectable className="font-normal text-xs text-[#737373] tabular-nums">
              {r.publicRef}
            </RNText>
            <PayoutStateBadge state={r.state} />
          </View>
          <RNText
            accessibilityRole="header"
            numberOfLines={1}
            adjustsFontSizeToFit
            className="mt-2 font-medium text-3xl text-gold tabular-nums"
          >
            {r.totalAmountInr != null
              ? formatInr(r.totalAmountInr)
              : `${r.itemCount} card${r.itemCount === 1 ? '' : 's'}`}
          </RNText>
          <RNText className="mt-1 font-normal text-sm text-[#525252]">
            {r.itemCount} card event{r.itemCount === 1 ? '' : 's'} · submitted{' '}
            {formatDateTime(r.submittedAt)} by {r.advisor.fullName}
          </RNText>
        </View>
      </Appear>
      {r.state === 'PENDING_APPROVALS' ? (
        <Appear index={1}>
          <Callout kind="neutral">
            {r.managerStepRequired === false
              ? 'Paid only after the Admin approves'
              : 'Paid only after both approvals'}
          </Callout>
        </Appear>
      ) : null}
      <ErrorText>{error}</ErrorText>
      <Appear index={2}>
        <Card className="gap-1">
          <RNText accessibilityRole="header" className="font-medium text-base text-ink">
            Approvals
          </RNText>
          {r.managerStepRequired === false ? (
            <Muted className="text-xs">
              Your own request as a Manager: the Admin approves and sets the amount.
            </Muted>
          ) : (
            row(
              `Manager (${r.managerApprover?.fullName ?? '—'})`,
              r.approvals.manager,
              r.state === 'PENDING_APPROVALS',
            )
          )}
          {row('Admin', r.approvals.admin, r.state === 'PENDING_APPROVALS', true)}
          {r.state === 'CANCELLED' ? (
            <Callout kind="danger">{`Cancelled: ${r.cancelReason ?? ''}`}</Callout>
          ) : null}
          {r.payment ? (
            <View className="mt-1 rounded-lg bg-raised px-3 py-2.5">
              <Muted className="text-xs">
                Payment {r.payment.state.toLowerCase().replace(/_/g, ' ')} ·{' '}
                {formatInr(r.payment.amountInr)} · ref {r.payment.transferReference} ·{' '}
                {formatDateTime(r.payment.paidAt)}
              </Muted>
            </View>
          ) : r.state === 'APPROVED' ? (
            <View className="mt-1 flex-row items-center gap-2 rounded-lg bg-raised px-3 py-2.5">
              <Icon name="hourglass-outline" size={16} color={colors.subtle} />
              <RNText className="flex-1 font-normal text-sm text-[#525252]">
                {r.managerStepRequired === false ? 'Approved' : 'Both approved'} — awaiting Accounts
                payment
              </RNText>
            </View>
          ) : null}
        </Card>
      </Appear>
      {r.receipt ? (
        <Appear index={3}>
          <Card className="gap-3">
            <View className="flex-row items-center gap-3">
              <Text className="flex-1 font-medium text-base">
                {r.state === 'PAID'
                  ? 'Paid'
                  : (RECEIPT_LABEL[r.receipt.state] ?? 'Payment recorded')}
              </Text>
              <Badge
                label={r.state === 'PAID' ? 'Paid' : 'In progress'}
                variant={r.state === 'PAID' ? 'success' : 'warning'}
              />
            </View>
            <RNText
              numberOfLines={1}
              adjustsFontSizeToFit
              className="font-medium text-2xl text-ink tabular-nums"
            >
              {formatInr(r.receipt.amountInr)}
            </RNText>
            <View>
              <KeyValue
                label="Paid on"
                value={`${formatDateTime(r.receipt.paidAt)}${r.receipt.method ? ` · ${r.receipt.method}` : ''}`}
              />
              <KeyValue
                label="Bank reference"
                value={r.receipt.transferReferenceMasked ?? '—'}
                last
              />
            </View>
            <Muted className="text-xs">
              Transferred by KBS Accounts to your registered bank account. Card events in this
              request are paid for this event.
            </Muted>
          </Card>
        </Appear>
      ) : null}
      {r.me.canApprove || r.me.canCancel ? (
        <Appear index={4}>
          <Card className="gap-3">
            <Input
              label="Reason (required to reject or cancel)"
              icon="create-outline"
              value={reason}
              onChangeText={setReason}
              placeholder="Reason"
            />
            <View className="flex-row flex-wrap gap-2">
              {r.me.canApprove ? (
                <>
                  <Button
                    title={`Approve as ${r.me.role?.toLowerCase()}`}
                    icon="checkmark"
                    className="flex-1"
                    disabled={busy}
                    onPress={() =>
                      void act(() =>
                        api.post(`/payouts/requests/${r.id}/approvals`, {
                          decision: 'APPROVED',
                          ...(reason.trim() ? { reason: reason.trim() } : {}),
                        }),
                      )
                    }
                  />
                  <Button
                    title="Reject"
                    variant="destructive"
                    disabled={busy || reason.trim().length < 3}
                    onPress={() =>
                      void act(() =>
                        api.post(`/payouts/requests/${r.id}/approvals`, {
                          decision: 'REJECTED',
                          reason: reason.trim(),
                        }),
                      )
                    }
                  />
                </>
              ) : null}
              {r.me.canCancel ? (
                <Button
                  title="Cancel request"
                  variant="outline"
                  className="flex-1"
                  disabled={busy || reason.trim().length < 3}
                  onPress={() =>
                    void act(() =>
                      api.post(`/payouts/requests/${r.id}/cancel`, { reason: reason.trim() }),
                    )
                  }
                />
              ) : null}
            </View>
          </Card>
        </Appear>
      ) : null}
      <SectionHeader title="Itemised card events" className="mt-1" />
      {r.items.map((i, idx) => (
        <Appear key={i.id} index={5 + idx}>
          <Card className="gap-2.5">
            <View className="flex-row items-center gap-3">
              <View className="flex-1">
                <Text numberOfLines={1} className="font-medium text-base">
                  {i.lead.customerFullName}
                </Text>
                <Muted numberOfLines={1} className="text-xs">
                  {i.lead.publicRef} · {withBank(i.bank, i.card)}
                </Muted>
                {i.kind === 'REFERRAL' ? (
                  <Muted numberOfLines={1} className="text-xs">
                    Team share · lead of {i.sourceAdvisor?.fullName ?? 'a team Advisor'}
                  </Muted>
                ) : null}
              </View>
            </View>
            <View className="gap-1.5 rounded-lg bg-raised p-3">
              <View className="flex-row items-start gap-2">
                {/* provenance dot — bank */}
                <View className="mt-1.5 h-1.5 w-1.5 rounded-full bg-[#5B2BA3]" />
                <Muted className="flex-1 text-xs">
                  Bank reports the card as “{i.triggerFieldValue}”
                </Muted>
              </View>
              <View className="flex-row items-start gap-2">
                <View className="mt-1.5 h-1.5 w-1.5 rounded-full bg-[#215F7A]" />
                <Muted className="flex-1 text-xs">
                  Card activated {formatDateTime(i.eligibleAt)}
                </Muted>
              </View>
            </View>
            {i.warnings.length ? (
              <View className="flex-row flex-wrap gap-1.5">
                {i.warnings.map((w) => (
                  <Badge key={w} label={w} variant="warning" icon="warning-outline" />
                ))}
              </View>
            ) : null}
            {i.priorRequests.length ? (
              <Muted className="text-xs">
                Prior requests for this lead:{' '}
                {i.priorRequests.map((p) => `${p.publicRef} (${p.state.toLowerCase()})`).join(', ')}
              </Muted>
            ) : null}
          </Card>
        </Appear>
      ))}
    </View>,
  );
}
