import {
  type AdvisorProfileView,
  shareCodeOf,
  agentCodeInput,
  ApiClientError,
  formatDateTime,
} from '@kbs/shared';
import * as Linking from 'expo-linking';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text as RNText, View } from 'react-native';

import { SectionCard } from '@/components/advisor/parts';
import { humanize } from '@/components/team';
import {
  AppBar,
  Appear,
  Avatar,
  Badge,
  Button,
  Callout,
  Card,
  ErrorText,
  Icon,
  Input,
  ListItem,
  Overline,
  Screen,
  Skeleton,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { colors } from '@/lib/theme';

/** F-410 Advisor profile: identity summary (status/date only), reporting + Agent Code (F-402), bank last4/IFSC, support. No files or full numbers. */
export default function Profile() {
  const { user, signOut, refresh } = useSession();
  const [p, setP] = useState<AdvisorProfileView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setP((await api.get<AdvisorProfileView>('/me/profile')).data);
    } catch (e) {
      setError(e instanceof ApiClientError ? e.message : 'Could not load the profile.');
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const name = p?.fullName || user?.fullName || '(name pending)';
  const idStatus = p?.identity.status;
  return (
    <Screen scroll header={<AppBar title="Profile" />}>
      <Appear>
        <View className="rounded-2xl bg-white p-4">
          <View className="flex-row items-center gap-4">
            <Avatar name={name} size={48} />
            <View className="flex-1 gap-0.5">
              <RNText numberOfLines={1} className="font-medium text-lg text-ink">
                {name}
              </RNText>
              <RNText className="font-normal text-sm text-[#525252] tabular-nums">
                {p?.mobileMasked ?? user?.mobileMasked}
              </RNText>
              {p?.email ? (
                <RNText numberOfLines={1} className="font-normal text-sm text-[#525252]">
                  {p.email}
                </RNText>
              ) : null}
            </View>
          </View>
          <View className="mt-4 flex-row flex-wrap gap-2">
            <View className="flex-row items-center gap-1.5 rounded-md bg-raised px-2 py-1">
              <Icon name="briefcase-outline" size={16} color={colors.subtle} />
              <RNText className="font-medium text-xs text-ink">
                {user?.role ? humanize(user.role) : ''}
              </RNText>
            </View>
            {user ? (
              <View
                accessibilityLabel={`My link code ${shareCodeOf(user.publicRef)}, added to every apply link you share`}
                className="flex-row items-center gap-1.5 rounded-md bg-raised px-2 py-1"
              >
                <Icon name="link-outline" size={16} color={colors.subtle} />
                <RNText className="font-normal text-xs text-[#525252]">
                  My link code {shareCodeOf(user.publicRef)}
                </RNText>
              </View>
            ) : null}
            {p?.reporting.agentCode ? (
              <View className="flex-row items-center gap-1.5 rounded-md bg-raised px-2 py-1">
                <Icon name="key-outline" size={16} color={colors.subtle} />
                <RNText className="font-normal text-xs text-[#525252]">
                  Agent Code {p.reporting.agentCode}
                </RNText>
              </View>
            ) : null}
          </View>
        </View>
      </Appear>

      {!p && !error ? (
        <View accessibilityLabel="Loading" className="gap-3">
          <Skeleton className="h-64 w-full rounded-xl" />
        </View>
      ) : null}

      {p ? (
        <Appear index={1} className="gap-2">
          <Overline className="ml-1">Account</Overline>
          <Card className="px-4 py-1">
            <ListItem
              icon="shield-checkmark-outline"
              iconTone={
                idStatus === 'VERIFIED'
                  ? 'success'
                  : idStatus === 'FAILED'
                    ? 'destructive'
                    : 'warning'
              }
              title="Identity verification"
              subtitle={
                p.identity.verifiedAt
                  ? `Verified ${formatDateTime(p.identity.verifiedAt)}`
                  : 'Only the outcome and date are kept here'
              }
              right={
                <Badge
                  label={humanize(p.identity.status)}
                  variant={
                    idStatus === 'VERIFIED'
                      ? 'success'
                      : idStatus === 'FAILED'
                        ? 'destructive'
                        : 'warning'
                  }
                  size="sm"
                />
              }
            />
            <ListItem
              icon="people-outline"
              title={
                p.reporting.parent
                  ? `${p.reporting.parent.fullName} (${humanize(p.reporting.parent.role)})`
                  : 'KBS (no manager)'
              }
              subtitle={`Reporting · Agent Code: ${p.reporting.agentCode ?? '—'}${p.reporting.since ? ` · since ${formatDateTime(p.reporting.since)}` : ''}`}
            />
            <ListItem
              icon="card-outline"
              iconTone="gold"
              title="Payout bank account"
              subtitle={
                p.bank
                  ? `${p.bank.bankName} · ••••${p.bank.accountLast4} · ${p.bank.ifsc}`
                  : 'Not added yet'
              }
            />
            {p.idCard ? (
              <ListItem
                icon="id-card-outline"
                iconTone="info"
                title="Official ID card"
                subtitle={`${p.idCard.publicRef} · active`}
              />
            ) : null}
            <ListItem
              icon="headset-outline"
              iconTone="secondary"
              title="Support"
              subtitle={p.support.contact ?? 'Contact your reporting Manager or KBS office'}
              onPress={
                p.support.contact
                  ? () =>
                      void Linking.openURL(
                        p.support.contact!.includes('@')
                          ? `mailto:${p.support.contact}`
                          : `tel:${p.support.contact}`,
                      )
                  : undefined
              }
              last
            />
          </Card>
          {p.identity.verifiedAt ? (
            <RNText className="ml-1 font-normal text-xs text-[#737373]">
              Identity: only the outcome and date are kept here.
            </RNText>
          ) : null}
          {p.reporting.pendingChange ? (
            <Callout
              kind="warning"
              title="Agent Code change pending"
            >{`Change to ${p.reporting.pendingChange.toAgentCode} awaiting Admin approval`}</Callout>
          ) : null}
        </Appear>
      ) : null}

      <Appear index={2}>
        <SectionCard
          icon="swap-horizontal-outline"
          title="Change Agent Code"
          subtitle="Applies from today under KBS policy; if you already have leads the change waits for Admin approval. Earlier leads and payouts keep their original attribution"
        >
          <Input
            label="Agent Code"
            icon="key-outline"
            value={code}
            autoCapitalize="characters"
            onChangeText={(t) => setCode(agentCodeInput(t))}
          />
          <Button
            title="Apply code"
            disabled={code.length < 4}
            onPress={async () => {
              setMsg(null);
              setError(null);
              try {
                const r = await api.post<{
                  status: 'APPLIED' | 'PENDING_APPROVAL';
                  reportingParent: { fullName: string };
                }>('/me/agent-code', { code });
                setMsg(
                  r.data.status === 'APPLIED'
                    ? `Now reporting to ${r.data.reportingParent.fullName}.`
                    : `Change to ${r.data.reportingParent.fullName} is awaiting Admin approval; your current reporting person is unchanged until then.`,
                );
                setCode('');
                await refresh();
                await load();
              } catch (e) {
                setError(e instanceof ApiClientError ? e.message : 'Could not apply the code.');
              }
            }}
          />
          {msg ? <Callout kind="success">{msg}</Callout> : null}
          <ErrorText>{error}</ErrorText>
        </SectionCard>
      </Appear>

      {/* F-824: the Advisor's own Agent Code and the Advisors who signed up with it */}
      <Appear index={3}>
        <Card className="px-4 py-1">
          <ListItem
            icon="people-outline"
            title="My team"
            subtitle="Your Agent Code and the Advisors who joined with it"
            onPress={() => router.push('/(advisor)/team' as never)}
            last
          />
        </Card>
      </Appear>

      {/* F-908: data rights and the privacy notice */}
      <Appear index={3}>
        <Card className="px-4 py-1">
          <ListItem
            icon="shield-checkmark-outline"
            title="Your data"
            subtitle="Download your data, correct it or ask to delete your account"
            onPress={() => router.push('/your-data' as never)}
          />
          <ListItem
            icon="document-text-outline"
            title="Privacy notice"
            onPress={() => router.push('/privacy' as never)}
            last
          />
        </Card>
      </Appear>

      <Appear index={3}>
        <Card className="px-4 py-1">
          <ListItem
            icon="log-out-outline"
            title="Sign out"
            destructive
            chevron={false}
            onPress={() => void signOut()}
            last
          />
        </Card>
      </Appear>
    </Screen>
  );
}
