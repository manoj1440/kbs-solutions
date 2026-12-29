import { ApiClientError, type BrowseCard, digitsOnly } from '@kbs/shared';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { FlatList, Text as RNText, RefreshControl, ScrollView, View } from 'react-native';

import { CreditCardArt } from '@/components/brand/credit-card-art';
import {
  Appear,
  Badge,
  Button,
  Card,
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
import { bankName, money, withBank } from '@/lib/cards';
import { colors } from '@/lib/theme';

interface Category {
  key: string;
  label: string;
}

/** S10 Card Catalogue (F-405): pincode first — with a pincode only the cards available there are listed; then search, category chips, Apply. */
export default function CardCatalogue() {
  const [cards, setCards] = useState<BrowseCard[]>([]);
  const [cats, setCats] = useState<Category[]>([]);
  const [category, setCategory] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [pincode, setPincode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const params = new URLSearchParams();
  if (category) params.set('category', category);
  if (q.trim()) params.set('q', q.trim());
  if (/^\d{6}$/.test(pincode)) params.set('pincode', pincode);
  const query = params.toString();
  /** Filters the cards on screen belong to; anything else shows placeholders until its own cards arrive (F-827). */
  const [shown, setShown] = useState<string | null>(null);
  const ready = shown === query;
  const latest = useRef(0);

  const load = useCallback(async () => {
    const request = ++latest.current;
    setLoading(true);
    setError(null);
    try {
      const [c, k] = await Promise.all([
        api.get<{ cards: BrowseCard[] }>(`/cards/browse?${query}`),
        cats.length ? Promise.resolve(null) : api.get<Category[]>('/catalogue/categories'),
      ]);
      if (k) setCats(k.data);
      if (request !== latest.current) return; // a newer filter or search is on its way
      setCards(c.data.cards);
      setShown(query);
    } catch (e) {
      if (request !== latest.current) return;
      setError(e instanceof ApiClientError ? e.message : 'Could not load the catalogue.');
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }, [query, cats.length]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const pin = /^\d{6}$/.test(pincode) ? pincode : null;
  const openCard = (item: BrowseCard) =>
    router.push({ pathname: '/(advisor)/card', params: { card: JSON.stringify(item), pincode } });

  const header = (
    <View className="gap-3 pb-1">
      <View className="min-h-12 flex-row items-center gap-3">
        <RNText accessibilityRole="header" className="flex-1 font-medium text-xl text-ink">
          Cards
        </RNText>
        {ready ? (
          <Muted className="tabular-nums">
            {`${cards.length} card${cards.length === 1 ? '' : 's'}`}
          </Muted>
        ) : null}
      </View>
      <Input
        icon="location-outline"
        placeholder="Customer pincode"
        hint={pin ? `Showing cards available at ${pin}` : undefined}
        value={pincode}
        keyboardType="number-pad"
        maxLength={6}
        onChangeText={(t) => setPincode(digitsOnly(t, 6))}
        onSubmitEditing={() => void load()}
      />
      <Input
        icon="search"
        placeholder="Search cards"
        value={q}
        onChangeText={setQ}
        onSubmitEditing={() => void load()}
        returnKeyType="search"
      />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        className="-mx-4"
        contentContainerClassName="gap-2 px-4"
      >
        {[{ key: null, label: 'All' } as { key: string | null; label: string }, ...cats].map(
          (c) => (
            <Chip
              key={c.key ?? 'all'}
              label={c.label}
              active={category === c.key || (c.key === null && category === null)}
              onPress={() => setCategory(category === c.key ? null : c.key)}
            />
          ),
        )}
      </ScrollView>
      {ready ? <ErrorText>{error}</ErrorText> : null}
    </View>
  );

  return (
    <Screen padded={false}>
      <FlatList
        data={ready ? cards : []}
        keyExtractor={(c) => c.id}
        contentContainerClassName="gap-3 px-4 pb-10 pt-1"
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
        ListHeaderComponent={header}
        ListEmptyComponent={
          !ready ? (
            error && !loading ? (
              <ErrorState message={error} onRetry={() => void load()} />
            ) : (
              <SkeletonList rows={3} />
            )
          ) : (
            <EmptyState
              icon="card-outline"
              title={pin ? `No cards for pincode ${pin}` : 'No cards match'}
              body={
                pin
                  ? 'No published card is available at this pincode. Check the pincode with the customer, or clear the search.'
                  : 'Cards appear here once KBS publishes them with an application link.'
              }
            />
          )
        }
        renderItem={({ item, index }) => (
          <Appear index={index}>
            <Card className="gap-3 p-3.5">
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel={`${withBank(item.bank, item.name)}. View details`}
                scaleTo={0.985}
                onPress={() => openCard(item)}
                className="flex-row gap-3.5"
              >
                <CreditCardArt bank={bankName(item.bank)} name={item.name} width={120} compact />
                <View className="flex-1 justify-center gap-1">
                  <RNText numberOfLines={2} className="font-medium text-base text-ink">
                    {item.name}
                  </RNText>
                  {bankName(item.bank) ? (
                    <Muted numberOfLines={1}>{bankName(item.bank)}</Muted>
                  ) : null}
                  {pin ? <Badge size="sm" dot label="Available here" variant="success" /> : null}
                </View>
              </PressableScale>
              <View className="flex-row items-center gap-3 border-t border-line pt-3">
                <View className="flex-1 gap-1">
                  <View className="flex-row items-center gap-1.5">
                    <Icon name="pricetag-outline" size={16} color={colors.subtle} />
                    <RNText numberOfLines={1} className="font-medium text-sm text-ink">
                      {money(item.joiningFee)} Joining Fee
                    </RNText>
                  </View>
                  {item.benefits[0] ? (
                    <View className="flex-row items-center gap-1.5">
                      <Icon name="gift-outline" size={16} color={colors.subtle} />
                      <Muted numberOfLines={1} className="flex-1 text-xs">
                        {item.benefits[0]}
                      </Muted>
                    </View>
                  ) : null}
                </View>
                <Button
                  title="Apply"
                  size="sm"
                  iconRight="arrow-forward"
                  onPress={() =>
                    router.push({
                      pathname: '/(advisor)/lead-new',
                      params: { cardId: item.id, pincode, startedAt: String(Date.now()) },
                    })
                  }
                />
              </View>
            </Card>
          </Appear>
        )}
      />
    </Screen>
  );
}
