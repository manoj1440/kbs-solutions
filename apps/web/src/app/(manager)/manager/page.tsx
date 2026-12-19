import { UserPlus } from 'lucide-react';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { MiniStat, StatStrip } from '@/components/ui/kit';
import { TrainingTeamTable } from '@/components/training-team-table';
import { apiFetch } from '@/lib/api';
import { requireRole } from '@/lib/require-role';
import type { TrainingTeamRow } from '@/lib/training-types';

import { type TeamAdvisorRow, TeamAdvisorsTable } from './team-advisors-table';

export const metadata = { title: 'My team' };

interface AgentCode {
  code: string;
  ownerUserId: string;
  status: string;
  expiresAt: string | null;
}

interface TeamUser extends TeamAdvisorRow {
  employeeCode: string | null;
  lastLoginAt: string | null;
  createdAt: string;
}

/** F-201/F-105 → F-811: Manager team list. Training columns arrive with F-205. */
export default async function ManagerTeam() {
  const [{ user }, users, team, agentCodes] = await Promise.all([
    requireRole('MANAGER', 'ADMIN'),
    apiFetch<TeamUser[]>('/users?pageSize=200'),
    apiFetch<TrainingTeamRow[]>('/training/team'),
    apiFetch<AgentCode[]>('/agent-codes')
      .then((r) => r.data)
      .catch(() => [] as AgentCode[]),
  ]);
  // the Admin gets every code from this endpoint, so keep only the viewer's own usable one
  const myCode = agentCodes.find((c) => c.ownerUserId === user.id && c.status === 'ACTIVE' && (!c.expiresAt || new Date(c.expiresAt) > new Date()))?.code;
  const telecallers = users.data.filter((u) => u.role === 'TELECALLER');
  const advisors = users.data.filter((u) => u.role === 'ADVISOR');
  const passed = team.data.filter((r) => r.status === 'PASSED').length;
  const expired = team.data.filter((r) => r.status === 'EXPIRED_DEACTIVATED').length;
  const activeAdvisors = advisors.filter((u) => u.status === 'ACTIVE').length;
  return (
    <div className="flex flex-col gap-3">
      <h1 className="sr-only">My team</h1>
        <StatStrip cols={4}>
          <MiniStat label="Telecallers" value={telecallers.length} hint="Reporting to you" tone="violet" />
          <MiniStat label="Training passed" value={passed} hint={`of ${team.data.length} enrolled`} tone="emerald" />
          <MiniStat label="Deadline passed" value={expired} hint="72h window ended" tone={expired ? 'rose' : 'slate'} />
          <MiniStat label="Advisors" value={advisors.length} hint={`${activeAdvisors} active`} tone="sky" href="/manager/advisors" />
        </StatStrip>
      {/* F-814 U2: full width each — side by side, both tables fell under the 700px card-mode threshold on desktop */}
      <div className="grid gap-3">
        <section aria-label="Telecallers" className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border-subtle p-3 pl-4">
            <div>
              <h2 className="text-sm font-medium text-foreground">Telecallers</h2>
              <p className="text-xs text-muted-foreground">Training status, deadline and best score per module</p>
            </div>
            <Button asChild size="sm" className="h-9">
              <Link href="/manager/telecallers/new">
                <UserPlus />
                Create Telecaller
              </Link>
            </Button>
          </div>
          <div className="min-h-0 flex-1">
            <TrainingTeamTable rows={team.data} linkBase="/manager/telecallers" />
          </div>
        </section>
        <section aria-label="Advisors" className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-card">
          <div className="border-b border-border-subtle px-4 py-3 text-xs text-muted-foreground"><h2 className="text-sm font-medium text-foreground">Advisors</h2>Advisors who joined with your Agent Code{myCode ? <> <code className="rounded-md bg-muted px-1.5 py-0.5 font-semibold text-foreground select-all">{myCode}</code></> : null}. You earn a share when the bank activates a card on one of their leads.</div>
          <div className="max-h-[32rem] min-h-0 flex-1 overflow-y-auto">
            <TeamAdvisorsTable rows={advisors} />
          </div>
        </section>
      </div>
    </div>
  );
}
