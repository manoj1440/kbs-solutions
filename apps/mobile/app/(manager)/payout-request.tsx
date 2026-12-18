import { useLocalSearchParams } from 'expo-router';

import { PayoutRequestScreen } from '@/components/payout-request-detail';

/** F-604: one payout request — evidence, the two approval rows and the Manager's approve / reject actions. */
export default function ManagerPayoutRequestScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <PayoutRequestScreen id={id} />;
}
