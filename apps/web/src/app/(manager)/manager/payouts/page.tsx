import { EntitlementsLedger } from '@/components/entitlements-ledger';
import { requireRole } from '@/lib/require-role';

export const metadata = { title: 'Team payouts' };

export default async function ManagerPayoutsPage({ searchParams }: { searchParams: Promise<{ state?: string; bankId?: string; advisorId?: string; page?: string }> }) {
  const { user } = await requireRole('MANAGER', 'ADMIN');
  return <EntitlementsLedger basePath="/manager/payouts" leadBase="/manager/leads" sp={await searchParams} title="Team payouts" selfId={user.role === 'MANAGER' ? user.id : undefined} />;
}
