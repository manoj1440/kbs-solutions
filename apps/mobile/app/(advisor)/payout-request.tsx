import { useLocalSearchParams } from 'expo-router';

import { PayoutRequestScreen } from '@/components/payout-request-detail';

export default function AdvisorPayoutRequestScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <PayoutRequestScreen id={id} />;
}
