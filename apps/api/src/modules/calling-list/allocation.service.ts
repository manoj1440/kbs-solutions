import type { ReassignRecordBody } from '@kbs/shared';
import { Injectable, Logger } from '@nestjs/common';

import type { Actor } from '../../common/actor';
import { AppError } from '../../common/errors/app-error';
import { RequestContextStore } from '../../common/request-context';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ConfigService } from '../config/config.service';
import { NotificationsService } from '../notifications/notifications.service';

export const ALLOCATION_ALGORITHM_VERSION = 'v1';
export type AllocationAlgorithm = 'ROUND_ROBIN_EQUAL' | 'WEIGHTED_BY_CAPACITY' | 'REGION_PREFERRED';

export interface AllocationResult {
  batchId: string;
  ran: boolean;
  /** Present when `ran=false`: why allocation did not happen (visible to Admin, REQ-21 §21.2 / REQ-06 §6.4). */
  blockedReason?: 'COMPLIANCE_NOT_CONFIRMED' | 'NO_ELIGIBLE_TELECALLER' | 'NOTHING_TO_ALLOCATE';
  assigned: number;
  unassigned: number;
  perTelecaller: Record<string, number>;
  algorithm: AllocationAlgorithm;
}

interface Eligible {
  userId: string;
  fullName: string;
  employeeCode: string | null;
  active: number;
  headroom: number | null;
  preferredStates: string[];
}

/**
 * F-305: allocation of accepted, unassigned calling records to trained, active Telecallers.
 * Batch allocation only touches records with `reviewStatus=ACCEPTED`, not hidden, not suppressed, and `assignedTelecallerUserId=null`.
 * The one automatic move of assigned records is `rebalance()` when a Telecaller passes training, and it only moves never-called records (A20).
 */
@Injectable()
export class AllocationService {
  private readonly log = new Logger(AllocationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly notifications: NotificationsService,
  ) {}

  algorithm(): AllocationAlgorithm {
    const a = this.config.getString('allocation.algorithm') ?? 'ROUND_ROBIN_EQUAL';
    return (['ROUND_ROBIN_EQUAL', 'WEIGHTED_BY_CAPACITY', 'REGION_PREFERRED'].includes(a) ? a : 'ROUND_ROBIN_EQUAL') as AllocationAlgorithm;
  }

  /** Compliance gate (REQ-21 §21.2): global compliance confirmation OR per-batch attestation. */
  private async allowed(batchId: string) {
    const batch = await this.prisma.client.customerImportBatch.findUnique({ where: { id: batchId }, select: { consentRepresentationConfirmed: true, status: true } });
    if (!batch) throw AppError.notFound('Batch');
    return batch.status === 'IMPORTED' && (this.config.getBool('compliance.callingListConsentConfirmedByCompliance') || batch.consentRepresentationConfirmed);
  }

  /** Called after import/review; silently no-ops when the gate is closed so the batch stays "imported but unallocated". */
  async allocateBatchIfAllowed(actor: Actor, batchId: string): Promise<AllocationResult> {
    if (!(await this.allowed(batchId))) {
      const unassigned = await this.prisma.client.callingRecord.count({ where: { batchId, reviewStatus: 'ACCEPTED', assignedTelecallerUserId: null, hiddenAt: null } });
      return { batchId, ran: false, blockedReason: 'COMPLIANCE_NOT_CONFIRMED', assigned: 0, unassigned, perTelecaller: {}, algorithm: this.algorithm() };
    }
    return this.allocateBatch(actor, batchId);
  }

  /** Explicit Admin run (`POST /allocation/run`); fails loudly when the gate is closed. */
  async run(actor: Actor, batchId: string): Promise<AllocationResult> {
    if (!(await this.allowed(batchId))) throw new AppError('CONFLICT', 'Calling-list consent is not confirmed for this batch (compliance confirmation or per-batch attestation required).');
    return this.allocateBatch(actor, batchId);
  }

  async eligiblePool(): Promise<Eligible[]> {
    const cap = this.config.getInt('allocation.maxActivePerTelecaller');
    const users = await this.prisma.client.user.findMany({
      where: { role: 'TELECALLER', status: 'ACTIVE', trainingEnrollment: { status: 'PASSED' } },
      select: { id: true, fullName: true, employeeCode: true },
      orderBy: [{ employeeCode: 'asc' }, { createdAt: 'asc' }],
    });
    if (!users.length) return [];
    const loads = await this.prisma.client.callingRecord.groupBy({
      by: ['assignedTelecallerUserId'],
      where: { assignedTelecallerUserId: { in: users.map((u) => u.id) }, hiddenAt: null, interactionStatus: { notIn: ['COMPLETED', 'DECLINED', 'UNREACHABLE'] } },
      _count: { _all: true },
    });
    const load = new Map(loads.map((l) => [l.assignedTelecallerUserId as string, l._count._all]));
    const regionPrefs = this.config.getJson<Record<string, string[]>>('allocation.regionPreferences') ?? {};
    return users
      .map((u) => {
        const active = load.get(u.id) ?? 0;
        const prefs = (u.employeeCode && regionPrefs[u.employeeCode]) || [];
        return { userId: u.id, fullName: u.fullName, employeeCode: u.employeeCode, active, headroom: cap === null ? null : Math.max(0, cap - active), preferredStates: prefs };
      })
      .filter((e) => e.headroom === null || e.headroom > 0);
  }

  private async allocateBatch(actor: Actor, batchId: string): Promise<AllocationResult> {
    const algorithm = this.algorithm();
    const records = await this.prisma.client.callingRecord.findMany({
      where: { batchId, reviewStatus: 'ACCEPTED', assignedTelecallerUserId: null, hiddenAt: null, suppressed: false },
      select: { id: true, resolvedState: true },
      orderBy: { sourceRowNumber: 'asc' },
    });
    if (!records.length) return { batchId, ran: true, blockedReason: 'NOTHING_TO_ALLOCATE', assigned: 0, unassigned: 0, perTelecaller: {}, algorithm };
    const pool = await this.eligiblePool();
    if (!pool.length) {
      this.log.warn(`allocation: no eligible Telecaller for batch ${batchId}; ${records.length} record(s) stay unassigned`);
      return { batchId, ran: true, blockedReason: 'NO_ELIGIBLE_TELECALLER', assigned: 0, unassigned: records.length, perTelecaller: {}, algorithm };
    }

    const plan = this.plan(algorithm, pool, records);
    const perTelecaller: Record<string, number> = {};
    const now = new Date();
    const byUser = new Map<string, string[]>();
    for (const [recordId, userId] of plan) {
      const ids = byUser.get(userId);
      if (ids) ids.push(recordId);
      else byUser.set(userId, [recordId]);
    }
    await this.prisma.client.$transaction(async (tx) => {
      // first, so that a second run of this batch waits here
      await tx.customerImportBatch.update({ where: { id: batchId }, data: { allocatedAt: now } });
      for (const [userId, recordIds] of byUser) {
        for (let i = 0; i < recordIds.length; i += 500) {
          // still unassigned? another run may have given the record out since the plan was made
          const given = await tx.callingRecord.updateManyAndReturn({ where: { id: { in: recordIds.slice(i, i + 500) }, assignedTelecallerUserId: null, hiddenAt: null }, data: { assignedTelecallerUserId: userId, assignedAt: now }, select: { id: true } });
          if (!given.length) continue;
          await tx.allocationEvent.createMany({
            data: given.map((r) => ({ callingRecordId: r.id, fromTelecallerUserId: null, toTelecallerUserId: userId, batchId, actorUserId: actor.userId, reason: 'AUTO_ALLOCATION', algorithmVersion: `${algorithm}:${ALLOCATION_ALGORITHM_VERSION}` })),
          });
          perTelecaller[userId] = (perTelecaller[userId] ?? 0) + given.length;
        }
      }
    }, { timeout: Math.max(30_000, plan.size * 5), maxWait: 10_000 });
    const assigned = Object.values(perTelecaller).reduce((x, y) => x + y, 0);
    for (const [userId, n] of Object.entries(perTelecaller)) {
      await this.notifications.notify({
        recipientUserId: userId,
        kind: 'ASSIGNMENT_NEW',
        title: `New customers assigned (${n})`,
        body: `${n} new customer${n === 1 ? '' : 's'} added to your calling queue.`,
        deepLink: { entityType: 'CallingQueue', entityId: userId },
        sourceRef: { batchId },
        dedupeKey: `assignment:${batchId}:${userId}:${now.getTime()}`,
      });
    }
    RequestContextStore.audit({ entityId: batchId, after: { algorithm, assigned, unassigned: records.length - plan.size, perTelecaller } });
    return { batchId, ran: true, assigned, unassigned: records.length - plan.size, perTelecaller, algorithm };
  }

  /**
   * Deterministic plan. ROUND_ROBIN_EQUAL: always give the next record to the least-loaded Telecaller (ties by employee code, then name),
   * which yields the 4/3/3 split for 10 records over 3 fresh Telecallers. WEIGHTED_BY_CAPACITY: same, but the "load" is filled-fraction
   * of the cap. REGION_PREFERRED: first choose among Telecallers preferring the record's state, else fall back to ROUND_ROBIN_EQUAL.
   */
  plan(algorithm: AllocationAlgorithm, pool: Eligible[], records: { id: string; resolvedState: string | null }[]): Map<string, string> {
    const out = new Map<string, string>();
    const cap = this.config.getInt('allocation.maxActivePerTelecaller');
    const state = pool.map((p) => ({ ...p, given: 0 }));
    const canTake = (p: (typeof state)[number]) => cap === null || p.active + p.given < cap;
    const score = (p: (typeof state)[number]) => (algorithm === 'WEIGHTED_BY_CAPACITY' && cap ? (p.active + p.given) / cap : p.active + p.given);
    const pick = (cands: typeof state) =>
      cands
        .filter(canTake)
        .sort((a, b) => score(a) - score(b) || (a.employeeCode ?? '￿').localeCompare(b.employeeCode ?? '￿') || a.fullName.localeCompare(b.fullName) || a.userId.localeCompare(b.userId))[0];
    for (const r of records) {
      let chosen: (typeof state)[number] | undefined;
      if (algorithm === 'REGION_PREFERRED' && r.resolvedState) {
        const st = r.resolvedState.toUpperCase();
        chosen = pick(state.filter((p) => p.preferredStates.some((s) => s.toUpperCase() === st)));
      }
      chosen ??= pick(state);
      if (!chosen) break; // everyone at cap → remaining stay unassigned
      chosen.given++;
      out.set(r.id, chosen.userId);
    }
    return out;
  }

  /**
   * A20 (user decision 2026-11-01): when a Telecaller passes training, even out loads across the eligible pool by moving records from
   * the busiest Telecaller to the least busy until they differ by at most one. Only never-called records move (UNTOUCHED, no call
   * attempt, no follow-up, not hidden/suppressed), newest assignment first, so a Telecaller never loses a customer they have worked.
   */
  async rebalance(trigger: { actorUserId: string; reason: string }) {
    // REQ-26 §26.1 step 3 / A20: customers imported while nobody had passed training are still unassigned — give them out first
    // (same consent gate and algorithm as an upload), otherwise the first trained Telecaller starts with an empty queue.
    const waiting = await this.prisma.client.callingRecord.findMany({
      where: { reviewStatus: 'ACCEPTED', assignedTelecallerUserId: null, hiddenAt: null, suppressed: false, batch: { status: 'IMPORTED' } },
      distinct: ['batchId'],
      select: { batchId: true },
    });
    for (const w of waiting) await this.allocateBatchIfAllowed({ userId: trigger.actorUserId } as Actor, w.batchId);
    if (!this.config.getBool('allocation.rebalanceOnTrainingPass')) return { moved: 0, perTelecaller: {} };
    const cap = this.config.getInt('allocation.maxActivePerTelecaller');
    const pool = (await this.eligiblePool()).map((p) => ({ ...p, load: p.active }));
    if (pool.length < 2) return { moved: 0, perTelecaller: {} };
    const movable = await this.prisma.client.callingRecord.findMany({
      where: { assignedTelecallerUserId: { in: pool.map((p) => p.userId) }, interactionStatus: 'UNTOUCHED', nextFollowUpAt: null, hiddenAt: null, suppressed: false, reviewStatus: 'ACCEPTED', callAttempts: { none: {} } },
      select: { id: true, batchId: true, assignedTelecallerUserId: true },
      orderBy: [{ assignedAt: 'desc' }, { sourceRowNumber: 'desc' }],
    });
    const spare = new Map<string, typeof movable>();
    for (const r of movable) spare.set(r.assignedTelecallerUserId as string, [...(spare.get(r.assignedTelecallerUserId as string) ?? []), r]);
    const order = (a: (typeof pool)[number], b: (typeof pool)[number]) => a.load - b.load || (a.employeeCode ?? '￿').localeCompare(b.employeeCode ?? '￿') || a.userId.localeCompare(b.userId);
    // grouped by who gives and who receives: one statement per record outlasts the transaction for a list of normal size
    const byPair = new Map<string, { from: string; to: string; ids: string[] }>();
    let planned = 0;
    for (;;) {
      const to = pool.filter((p) => cap === null || p.load < cap).sort(order)[0];
      const from = pool.filter((p) => spare.get(p.userId)?.length).sort((a, b) => order(b, a))[0];
      if (!to || !from || from.load - to.load <= 1) break;
      const record = spare.get(from.userId)?.shift() as (typeof movable)[number];
      const pair = byPair.get(`${from.userId}|${to.userId}`) ?? { from: from.userId, to: to.userId, ids: [] };
      pair.ids.push(record.id);
      byPair.set(`${from.userId}|${to.userId}`, pair);
      planned++;
      from.load--;
      to.load++;
    }
    if (!planned) return { moved: 0, perTelecaller: {} };
    const now = new Date();
    const perTelecaller: Record<string, number> = {};
    await this.prisma.client.$transaction(async (tx) => {
      for (const { from, to, ids } of byPair.values()) {
        for (let i = 0; i < ids.length; i += 500) {
          // re-check inside the transaction: a call may have started since the plan was made
          const moved = await tx.callingRecord.updateManyAndReturn({ where: { id: { in: ids.slice(i, i + 500) }, assignedTelecallerUserId: from, interactionStatus: 'UNTOUCHED', callAttempts: { none: {} } }, data: { assignedTelecallerUserId: to, assignedAt: now }, select: { id: true, batchId: true } });
          if (!moved.length) continue;
          await tx.allocationEvent.createMany({ data: moved.map((r) => ({ callingRecordId: r.id, fromTelecallerUserId: from, toTelecallerUserId: to, batchId: r.batchId, actorUserId: trigger.actorUserId, reason: `REBALANCE: ${trigger.reason}`, algorithmVersion: `REBALANCE:${ALLOCATION_ALGORITHM_VERSION}` })) });
          perTelecaller[to] = (perTelecaller[to] ?? 0) + moved.length;
        }
      }
    }, { timeout: Math.max(60_000, planned * 20), maxWait: 10_000 });
    for (const [userId, n] of Object.entries(perTelecaller)) {
      await this.notifications.notify({
        recipientUserId: userId,
        kind: 'ASSIGNMENT_NEW',
        title: `New customers assigned (${n})`,
        body: `${n} customer${n === 1 ? '' : 's'} added to your calling queue.`,
        deepLink: { entityType: 'CallingQueue', entityId: userId },
        dedupeKey: `rebalance:${userId}:${now.getTime()}`,
      });
    }
    const moved = Object.values(perTelecaller).reduce((a, b) => a + b, 0);
    this.log.log(`rebalance (${trigger.reason}): moved ${moved} record(s)`);
    return { moved, perTelecaller };
  }

  /** Org / team / own totals (REQ-06 §6.4 visibility). */
  async batchTotals(batchId: string) {
    const [byStatus, assigned, unassigned, hidden, suppressed] = await Promise.all([
      this.prisma.client.callingRecord.groupBy({ by: ['reviewStatus'], where: { batchId }, _count: { _all: true } }),
      this.prisma.client.callingRecord.count({ where: { batchId, assignedTelecallerUserId: { not: null } } }),
      this.prisma.client.callingRecord.count({ where: { batchId, reviewStatus: 'ACCEPTED', hiddenAt: null, assignedTelecallerUserId: null } }),
      this.prisma.client.callingRecord.count({ where: { batchId, hiddenAt: { not: null } } }),
      this.prisma.client.callingRecord.count({ where: { batchId, suppressed: true } }),
    ]);
    return { byReviewStatus: Object.fromEntries(byStatus.map((s) => [s.reviewStatus, s._count._all])), assigned, unassigned, hidden, suppressed };
  }

  /**
   * Manual reassignment (REQ-15 §15.1): Manager only within own team (both current and target Telecaller), Admin anywhere.
   * The record keeps its history and outcomes; an AllocationEvent records from/to/actor/reason.
   */
  async reassign(actor: Actor, recordId: string, body: ReassignRecordBody) {
    const r = await this.prisma.client.callingRecord.findUnique({ where: { id: recordId }, select: { id: true, assignedTelecallerUserId: true, hiddenAt: true, batchId: true, fullName: true, reviewStatus: true } });
    if (!r) throw AppError.notFound('Record');
    if (r.hiddenAt) throw new AppError('CONFLICT', 'Hidden records cannot be reassigned.');
    if (r.assignedTelecallerUserId === body.toTelecallerUserId) throw new AppError('CONFLICT', 'The record is already assigned to that Telecaller.');
    const target = await this.prisma.client.user.findUnique({ where: { id: body.toTelecallerUserId }, select: { id: true, role: true, status: true, fullName: true, trainingEnrollment: { select: { status: true } } } });
    if (!target || target.role !== 'TELECALLER') throw new AppError('VALIDATION_FAILED', 'Target must be a Telecaller.');
    if (target.status !== 'ACTIVE') throw new AppError('VALIDATION_FAILED', 'Target Telecaller is not active.');
    if (target.trainingEnrollment?.status !== 'PASSED') throw new AppError('VALIDATION_FAILED', 'Target Telecaller has not completed training.');
    if (actor.role === 'MANAGER') {
      const inTeam = (id: string | null) => Boolean(id && actor.teamUserIds.includes(id));
      if (!inTeam(target.id) || !inTeam(r.assignedTelecallerUserId)) {
        throw new AppError('RBAC_FORBIDDEN', 'Managers can only reassign within their own team; ask the Admin for cross-team moves.');
      }
    }
    if (!r.assignedTelecallerUserId) {
      // a first assignment puts the customer up for calling, so it passes the same gates as allocation
      if (r.reviewStatus !== 'ACCEPTED') throw new AppError('CONFLICT', 'Accept this record in the review queue before assigning it.');
      if (!(await this.allowed(r.batchId))) throw new AppError('CONFLICT', 'Calling consent is not confirmed for this list. Confirm it before assigning customers.');
    }
    const now = new Date();
    await this.prisma.client.$transaction(async (tx) => {
      const moved = await tx.callingRecord.updateMany({ where: { id: recordId, assignedTelecallerUserId: r.assignedTelecallerUserId, hiddenAt: null }, data: { assignedTelecallerUserId: target.id, assignedAt: now } });
      if (!moved.count) throw new AppError('CONFLICT', 'This record was just changed by someone else. Refresh and try again.');
      await tx.allocationEvent.create({ data: { callingRecordId: recordId, fromTelecallerUserId: r.assignedTelecallerUserId, toTelecallerUserId: target.id, batchId: r.batchId, actorUserId: actor.userId, reason: `MANUAL_REASSIGNMENT: ${body.reason}` } });
    });
    await this.notifications.notify({ recipientUserId: target.id, kind: 'ASSIGNMENT_NEW', title: 'New customer assigned (1)', body: `${r.fullName} was moved to your calling queue.`, deepLink: { entityType: 'CallingRecord', entityId: recordId }, dedupeKey: `reassign:${recordId}:${now.getTime()}` });
    RequestContextStore.audit({ entityId: recordId, before: { assignedTelecallerUserId: r.assignedTelecallerUserId }, after: { assignedTelecallerUserId: target.id }, reason: body.reason });
    return { id: recordId, assignedTelecallerUserId: target.id, assignedTelecaller: { id: target.id, fullName: target.fullName }, assignedAt: now.toISOString() };
  }

  /** Distribution view: Admin = every Telecaller, Manager = own team (REQ-06 §6.4). Flags inactive Telecallers still holding records (F-305 §5). */
  async distribution(actor: Actor) {
    const where = actor.role === 'MANAGER' ? { id: { in: actor.teamUserIds }, role: 'TELECALLER' as const } : { role: 'TELECALLER' as const };
    const users = await this.prisma.client.user.findMany({ where, select: { id: true, fullName: true, employeeCode: true, status: true, trainingEnrollment: { select: { status: true } } }, orderBy: { fullName: 'asc' } });
    const groups = await this.prisma.client.callingRecord.groupBy({ by: ['assignedTelecallerUserId', 'interactionStatus'], where: { assignedTelecallerUserId: { in: users.map((u) => u.id) }, hiddenAt: null }, _count: { _all: true } });
    const byUser = new Map<string, Record<string, number>>();
    for (const g of groups) {
      const m = byUser.get(g.assignedTelecallerUserId as string) ?? {};
      m[g.interactionStatus] = g._count._all;
      byUser.set(g.assignedTelecallerUserId as string, m);
    }
    const unassigned = actor.role === 'ADMIN' ? await this.prisma.client.callingRecord.count({ where: { assignedTelecallerUserId: null, reviewStatus: 'ACCEPTED', hiddenAt: null } }) : null;
    return {
      telecallers: users.map((u) => {
        const s = byUser.get(u.id) ?? {};
        const active = Object.values(s).reduce((a, b) => a + b, 0);
        return { id: u.id, fullName: u.fullName, employeeCode: u.employeeCode, status: u.status, trained: u.trainingEnrollment?.status === 'PASSED', eligible: u.status === 'ACTIVE' && u.trainingEnrollment?.status === 'PASSED', active, byStatus: s, needsReassignment: u.status !== 'ACTIVE' && active > 0 };
      }),
      unassigned,
    };
  }
}
