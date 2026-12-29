import {
  ApiClientError,
  type AvailableCard,
  type CallAttemptView,
  type CallOutcome,
  createKeyKeeper,
  formatDateTime,
  OUTCOME_LABELS,
  recordingChip,
} from '@kbs/shared';
import { useEffect, useState } from 'react';
import { Switch, Text as RNText, View } from 'react-native';

import {
  Badge,
  Button,
  Callout,
  Card,
  Chip,
  ChoiceRow,
  ErrorText,
  Icon,
  Input,
  Muted,
  Text,
} from '@/components/ui';
import { api } from '@/lib/api';
import { colors } from '@/lib/theme';

const LIVE = new Set(['REQUESTED', 'RINGING', 'CONNECTED']);
const STATE_LABEL: Record<CallAttemptView['providerState'], string> = {
  REQUESTED: 'Requesting connection…',
  RINGING: 'Ringing…',
  CONNECTED: 'Connected',
  ENDED: 'Call ended',
  FAILED: 'Call failed',
  NO_ANSWER: 'No answer',
  UNKNOWN: 'Unknown',
};

/**
 * F-309 §7 / F-310: persistent call control bar + outcome editor on the record screen.
 * One idempotency key per tap; the key is kept until the server answers, so neither a double tap nor a tap after a lost reply
 * can ring the customer twice.
 */
export function CallDesk({
  recordId,
  canCall,
  cards,
  lastOutcomeAt,
  onChanged,
}: {
  recordId: string;
  canCall: boolean;
  cards: AvailableCard[];
  /** When the newest outcome on this record was saved; a call after it is still "open" for an outcome. */
  lastOutcomeAt: string | null;
  onChanged: () => Promise<void>;
}) {
  const [call, setCall] = useState<CallAttemptView | null>(null);
  const [dialing, setDialing] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false); // dialed, but KBS did not answer
  const [dialKeys] = useState(createKeyKeeper);
  const [outcomeKeys] = useState(createKeyKeeper);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const [outcome, setOutcome] = useState<CallOutcome | null>(null);
  const [remarks, setRemarks] = useState('');
  const [followUpAt, setFollowUpAt] = useState('');
  const [cardId, setCardId] = useState<string | null>(null);
  const [dnc, setDnc] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const live = call !== null && LIVE.has(call.providerState);

  // the agent may leave for the card screen to share during a call; coming back must not lose the call (or its outcome link)
  useEffect(() => {
    let alive = true;
    void api
      .get<CallAttemptView[]>(`/calling/records/${recordId}/calls`)
      .then((r) => {
        const latest = r.data[0];
        if (!alive || !latest) return;
        const started = new Date(latest.initiatedAt).getTime();
        const recent = Date.now() - started < 30 * 60_000;
        const noOutcomeYet = !lastOutcomeAt || new Date(lastOutcomeAt).getTime() < started;
        if (recent && noOutcomeYet) {
          setCall((c) => c ?? latest);
          setNow(Date.now());
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [recordId, lastOutcomeAt]);

  // after a lost reply, look for the call it started so that its outcome is linked to it
  const knownCallId = call?.id;
  useEffect(() => {
    if (!unconfirmed) return;
    let tries = 0;
    const id = setInterval(async () => {
      if (++tries > 20) return clearInterval(id);
      try {
        const latest = (await api.get<CallAttemptView[]>(`/calling/records/${recordId}/calls`)).data[0];
        const started = latest ? new Date(latest.initiatedAt).getTime() : 0;
        if (!latest || latest.id === knownCallId || Date.now() - started > 5 * 60_000) return;
        dialKeys.reset();
        setUnconfirmed(false);
        setError(null);
        setCall(latest);
        setNow(Date.now());
      } catch {
        /* still offline: try again */
      }
    }, 3000);
    return () => clearInterval(id);
  }, [unconfirmed, recordId, knownCallId, dialKeys]);

  // poll while the call is live (SSE later)
  useEffect(() => {
    if (!call || !LIVE.has(call.providerState)) return;
    const id = setInterval(async () => {
      try {
        const r = await api.get<CallAttemptView>(`/calls/${call.id}`);
        setCall(r.data);
        setNow(Date.now());
      } catch {
        /* keep last state */
      }
    }, 2000);
    return () => clearInterval(id);
  }, [call]);

  const dial = async () => {
    setError(null);
    setDialing(true);
    try {
      const r = await api.post<CallAttemptView>(
        '/calls',
        { callingRecordId: recordId },
        dialKeys.keyFor(recordId),
      );
      setCall(r.data);
      setUnconfirmed(false);
      dialKeys.reset();
      setNow(Date.now());
    } catch (e) {
      if (e instanceof ApiClientError && e.status < 500) {
        dialKeys.reset();
        setUnconfirmed(false);
        setError(e.message);
      } else {
        // no answer from KBS: the call may be ringing. The key stays, so another tap returns that call instead of dialing.
        setUnconfirmed(true);
        setError(
          'KBS did not answer, so the call may have started. If your phone rings, answer it. If not, tap the button again.',
        );
      }
    } finally {
      setDialing(false);
    }
  };

  // once ended, the provider-confirmed duration wins over webhook arrival times (they differ, e.g. on delayed events)
  const elapsed =
    call?.endedAt && call.durationSec !== null
      ? call.durationSec
      : call?.connectedAt
        ? Math.max(
            0,
            Math.round(
              ((call.endedAt ? new Date(call.endedAt).getTime() : now) -
                new Date(call.connectedAt).getTime()) /
                1000,
            ),
          )
        : null;

  const submit = async () => {
    if (!outcome) return;
    setSaving(true);
    setSaveError(null);
    setSaved(null);
    try {
      const body: Record<string, unknown> = {
        outcome,
        remarks: remarks || undefined,
        selectedCardId: cardId ?? undefined,
        doNotContact: dnc || undefined,
        callAttemptId: call?.id,
      };
      if (outcome === 'FOLLOW_UP') body.followUpAt = new Date(followUpAt).toISOString();
      const r = await api.post<{ hidden: boolean; interactionStatus: string }>(
        `/calling/records/${recordId}/outcomes`,
        body,
        outcomeKeys.keyFor([recordId, body]),
      );
      outcomeKeys.reset();
      setSaved(
        r.data.hidden
          ? 'Outcome saved — this customer moved to History.'
          : `Outcome saved (${r.data.interactionStatus.replace('_', ' ').toLowerCase()}).`,
      );
      setOutcome(null);
      setRemarks('');
      setFollowUpAt('');
      setCardId(null);
      setDnc(false);
      await onChanged();
    } catch (e) {
      setSaveError(e instanceof ApiClientError ? e.message : 'Could not save the outcome.');
    } finally {
      setSaving(false);
    }
  };

  const stateTone = call
    ? call.providerState === 'CONNECTED'
      ? 'success'
      : call.providerState === 'FAILED' || call.providerState === 'NO_ANSWER'
        ? 'destructive'
        : 'info'
    : 'secondary';
  const timer =
    elapsed !== null
      ? `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`
      : null;

  return (
    <View className="gap-4">
      <Card className="gap-3">
        <View className="flex-row items-center gap-3">
          <View className="flex-1">
            <Text className="font-medium text-base">Call</Text>
            <Muted className="text-xs" numberOfLines={1}>
              {call ? `To ${call.targetMobileMasked}` : 'No call started yet'}
            </Muted>
          </View>
        </View>
        {/* own row: the long "Requesting connection…" label used to squeeze the number onto two lines */}
        {call ? <Badge label={STATE_LABEL[call.providerState]} variant={stateTone} dot /> : null}
        {call?.disclosureText ? (
          <Callout kind="warning" title="Say before dialing" icon="megaphone-outline">
            {`“${call.disclosureText}”`}
          </Callout>
        ) : null}
        {call ? (
          <View className="flex-row items-center justify-between rounded-lg bg-raised px-4 py-3">
            <View className="flex-1">
              <Muted className="text-xs">started {formatDateTime(call.initiatedAt)}</Muted>
              {call.failureReason ? (
                <Muted className="text-xs">Reason: {call.failureReason}</Muted>
              ) : null}
            </View>
            {timer ? (
              <RNText className="font-medium text-2xl text-ink tabular-nums">{timer}</RNText>
            ) : null}
          </View>
        ) : null}
        {call && !live ? (
          <Badge
            label={recordingChip(call.recording?.status)}
            variant={call.recording?.status === 'AVAILABLE' ? 'success' : 'secondary'}
            icon="mic-outline"
          />
        ) : null}
        <ErrorText>{error}</ErrorText>
        {!canCall ? (
          <Callout kind="neutral" icon="call-outline">
            Calling is not available for this customer.
          </Callout>
        ) : live ? (
          <View className="flex-row items-center gap-3 rounded-lg bg-[#E6F4F2] px-4 py-3">
            <View className="h-2 w-2 rounded-full bg-[#0F766E]" />
            <RNText className="flex-1 font-normal text-sm text-[#115E59]">
              {call?.providerState === 'REQUESTED' || call?.providerState === 'RINGING'
                ? 'Your phone will ring from the KBS number — answer it and the customer is connected.'
                : 'Call in progress on your phone. Record the outcome once it ends.'}
            </RNText>
          </View>
        ) : (
          <Button
            title={
              call
                ? call.providerState === 'FAILED'
                  ? 'Retry call'
                  : 'Call again'
                : 'Call customer'
            }
            icon="call"
            size="lg"
            loading={dialing}
            disabled={dialing}
            onPress={() => void dial()}
          />
        )}
      </Card>

      <Card className="gap-4">
        <View className="flex-row items-center gap-3">
          <View className="flex-1">
            <Text className="font-medium text-base">Outcome</Text>
          </View>
        </View>
        <View accessibilityRole="radiogroup" className="gap-2">
          {(Object.keys(OUTCOME_LABELS) as CallOutcome[]).map((k) => (
            <ChoiceRow
              key={k}
              label={OUTCOME_LABELS[k]}
              selected={outcome === k}
              onPress={() => setOutcome(k)}
            />
          ))}
        </View>
        {outcome === 'FOLLOW_UP' ? (
          <Input
            label="Follow-up at (YYYY-MM-DD HH:mm)"
            icon="calendar-outline"
            placeholder="2026-09-23 11:00"
            value={followUpAt}
            onChangeText={setFollowUpAt}
          />
        ) : null}
        {(outcome === 'CONNECTED_INTERESTED' || outcome === 'CONNECTED_LINK_OR_PDF_SHARED') &&
        cards.length ? (
          <View className="gap-2">
            <RNText className="font-medium text-sm text-ink">Card discussed</RNText>
            <View className="flex-row flex-wrap gap-2">
              {cards.map((c) => (
                <Chip
                  key={c.id}
                  label={c.name}
                  icon="card-outline"
                  active={cardId === c.id}
                  onPress={() => setCardId(cardId === c.id ? null : c.id)}
                />
              ))}
            </View>
          </View>
        ) : null}
        <Input
          label={`Notes ${outcome === 'FOLLOW_UP' || outcome === 'DECLINED' ? '(required)' : '(optional)'}`}
          placeholder="What happened on the call"
          value={remarks}
          onChangeText={setRemarks}
          multiline
        />
        <View
          className={`flex-row items-center gap-3 rounded-lg border px-4 py-3 ${dnc ? 'border-[#F5C2BE] bg-[#FDEDEC]' : 'border-line bg-white'}`}
        >
          <Icon name="hand-left-outline" size={18} color={dnc ? colors.danger : colors.subtle} />
          <Text className="flex-1 text-md">Customer asked not to be contacted again</Text>
          <Switch
            value={dnc}
            onValueChange={setDnc}
            accessibilityLabel="do not contact"
            trackColor={{ true: colors.danger, false: '#D4D4D4' }}
          />
        </View>
        <Button
          title={saving ? 'Saving…' : 'Save outcome'}
          icon="checkmark"
          size="lg"
          loading={saving}
          disabled={
            !outcome ||
            saving ||
            (outcome === 'FOLLOW_UP' && Number.isNaN(new Date(followUpAt).getTime()))
          }
          onPress={() => void submit()}
        />
        {/* next to the button: at the top of this card both were scrolled out of view on a phone */}
        {saved ? (
          <View
            accessibilityLiveRegion="polite"
            className="flex-row items-center gap-2 rounded-lg bg-[#E6F4F2] px-3 py-2.5"
          >
            <Icon name="checkmark-circle-outline" size={16} color={colors.success} />
            <RNText className="flex-1 font-normal text-sm text-[#115E59]">{saved}</RNText>
          </View>
        ) : null}
        <ErrorText>{saveError}</ErrorText>
      </Card>
    </View>
  );
}
