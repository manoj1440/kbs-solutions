import { activationBucket, isBlankBankValue } from '@kbs/shared';
import { Injectable } from '@nestjs/common';

import type { Actor } from '../../common/actor';
import { AppError } from '../../common/errors/app-error';
import { Paginated } from '../../common/interceptors/response-envelope.interceptor';
import { payoutEvidence, seesMisSource } from '../../common/mis-source';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ConfigService } from '../config/config.service';
import { NotificationsService } from '../notifications/notifications.service';
import { HierarchyService } from '../users/hierarchy.service';


export interface EntitlementListQuery {
  page: number;
  pageSize: number;
  state?: string;
  advisorId?: string;
  bankId?: string;
  leadId?: string;
}

const OPEN_STATES = ['PENDING_HOLD', 'ELIGIBLE_AVAILABLE', 'RESERVED'] as const;

type Tx = Parameters<Parameters<PrismaService['client']['$transaction']>[0]>[0];
type PayoutEntitlement = Awaited<ReturnType<Tx['payoutEntitlement']['findUniqueOrThrow']>>;

/** The bank no longer reports a PAID card as active: never un-paid, raised as an exception (F-606 finds it by this reason text). */
export async function raiseCorrectionAfterPayment(tx: Tx, c: { id: string; batchId: string; reason: string; at?: Date }) {
  await tx.payoutEntitlementEvent.create({ data: { entitlementId: c.id, fromState: 'PAID', toState: 'PAID', batchId: c.batchId, reason: `Correction after payment — exception raised: ${c.reason}`, ...(c.at ? { at: c.at } : {}) } });
  await tx.outboxEvent.create({ data: { type: 'payouts.exception', payload: { entitlementId: c.id, batchId: c.batchId, reason: c.reason, jobId: `payouts.exception:${c.batchId}:${c.id}` } } });
}

/**
 * F-830: a reference the bank confirmed carries a payout with it. Moving it to another lead would leave the first lead's payout
 * open and create a second one for the same bank card, so it is refused while that payout exists.
 */
export async function assertReferenceMovable(db: Pick<Tx, 'payoutEntitlement'>, leadId: string, linkage: { verificationStatus: string }) {
  if (linkage.verificationStatus !== 'VERIFIED_BY_MIS_MATCH') return;
  if (await db.payoutEntitlement.count({ where: { leadId, state: { not: 'VOID' } } })) throw new AppError('CONFLICT', 'The bank confirmed this reference and a payout already exists for that lead, so the reference cannot be moved.');
}

/** F-831: shown to the people whose payout it was, so it names no other lead and no bank sheet. */
const WRONG_MATCH_REASON = 'The bank status on this lead belonged to another application, so this payout was cancelled.';

/** Why the bank match of a lead with these payouts cannot be corrected, or null. */
export function wrongMatchBlock(cards: { state: string; currentRequestId: string | null }[]): string | null {
  // REQ-18 §18.3: a card reference is never unlinked from its completed claim
  if (cards.some((c) => c.state === 'PAID')) return 'A payout for this lead is already paid, so its bank match stays as the record of that payment.';
  if (cards.some((c) => c.state === 'RESERVED' || (c.state !== 'VOID' && c.currentRequestId))) return 'A payout for this lead is in an open payout request. Cancel that request first, then correct the match.';
  return null;
}

/**
 * F-602 — the ONLY creator of `PayoutEntitlement` (ADR-008, INV-05/INV-06). Rate-free since the payout redesign (user
 * decision): when the bank MIS reports the card **activated** for a Lead-backed application, the lead becomes claimable
 * once (no amount, no rule). Admin prices the payout request; the Advisor never sees a per-card rate. A later MIS row that
 * no longer reports it active puts an open entitlement UNDER_REVIEW; PAID ones only raise an exception (F-606).
 */
@Injectable()
export class PayoutEligibilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly notifications: NotificationsService,
    private readonly hierarchy: HierarchyService,
  ) {}

  private blankTokens() {
    return this.config.getJson<string[]>('mis.blankValueTokens') ?? [];
  }

  private activation(snap: Record<string, unknown>, tokens: string[]): string | null {
    const raw = snap.cardActivationStatus;
    return typeof raw === 'string' && !isBlankBankValue(raw, tokens) ? raw.trim() : null;
  }

  /** Evaluate one lead after batch `batchId` was applied. Idempotent: one entitlement per lead activation. */
  async evaluateLead(leadId: string, batchId: string): Promise<{ created: string[]; reviewed: string[] }> {
    const lead = await this.prisma.client.lead.findUnique({ where: { id: leadId }, include: { statusSnapshot: true, linkages: { where: { supersededAt: null }, take: 1 } } });
    if (!lead?.statusSnapshot) return { created: [], reviewed: [] };
    const snap = lead.statusSnapshot as unknown as Record<string, unknown>;
    const tokens = this.blankTokens();
    const reviewed = await this.reviewLead(leadId, batchId, snap, tokens);
    const value = this.activation(snap, tokens);
    if (!value || activationBucket(value) !== 'active' || !lead.linkages[0]) return { created: [], reviewed }; // no uniquely identified application → nothing (REQ-28 P0)
    const misRow = await this.prisma.client.misRow.findFirst({ where: { batchId, matchedLeadId: leadId }, select: { id: true } });
    const created: string[] = [];
    let ent = await this.prisma.client.payoutEntitlement.findFirst({ where: { leadId, kind: 'OWN', state: { not: 'VOID' } }, orderBy: { createdAt: 'asc' } });
    if (ent) {
      // a correction that reports it active again re-opens a reviewed entitlement; any other state stays as it is
      if (ent.state === 'UNDER_REVIEW' || ent.state === 'PAID') await this.reopen(ent.id, batchId, value);
    } else {
      const parent = (await this.hierarchy.currentParentId(lead.advisorUserId)) ?? (await this.hierarchy.adminUserId());
      ent = await this.createOnce({ leadId, advisorUserId: lead.advisorUserId, reportingParentSnapshot: parent, bankId: lead.bankId, cardId: lead.cardId, eventKey: `lead:${leadId}:activation`, evidenceBatchId: batchId, evidenceMisRowId: misRow?.id ?? null, triggerFieldValue: value }, `Card activated: cardActivationStatus = "${value}"`);
      if (ent) created.push(ent.id);
    }
    // also when it already existed: the run that created it may have stopped before this message (one per entitlement)
    if (ent?.evidenceBatchId === batchId) await this.notifications.notify({ recipientUserId: lead.advisorUserId, kind: 'PAYOUT_ELIGIBLE', title: 'Card activated — request your payout', body: `${lead.publicRef}: the bank reports the card as activated. You can request the payout now.`, deepLink: { entityType: 'Lead', entityId: leadId }, dedupeKey: `payout:eligible:${ent.id}` });
    const referral = await this.ensureReferral(lead, batchId, value, misRow?.id ?? null);
    if (referral) created.push(referral);
    return { created, reviewed };
  }

  /** Creates an entitlement with its first event, or returns null when another run created the same one a moment earlier. */
  private async createOnce(data: { kind?: 'REFERRAL'; leadId: string; advisorUserId: string; reportingParentSnapshot: string; bankId: string; cardId: string; eventKey: string; evidenceBatchId: string; evidenceMisRowId: string | null; triggerFieldValue: string }, reason: string) {
    try {
      return await this.prisma.client.$transaction(async (tx) => {
        // F-831: the bank match may be taken off this lead at this very moment; then there is no status to pay for
        const [status] = await tx.$queryRaw<unknown[]>`SELECT 1 FROM "BankStatusSnapshot" WHERE "leadId" = ${data.leadId} FOR SHARE`;
        if (!status) return null;
        return await tx.payoutEntitlement.create({ data: { ...data, eligibleAt: new Date(), state: 'ELIGIBLE_AVAILABLE', events: { create: { fromState: null, toState: 'ELIGIBLE_AVAILABLE', batchId: data.evidenceBatchId, reason } } } });
      }, { timeout: 30_000, maxWait: 10_000 });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') return null;
      throw e;
    }
  }

  /**
   * Runs `fn` on the card's current row while nobody else can change it. Locks its request first and the card second, the
   * order approvals, cancel and payments use, so a bank correction can never overwrite what one of them just saved.
   */
  private async withCard<T>(id: string, fn: (tx: Tx, card: PayoutEntitlement) => Promise<T>): Promise<T> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const seen = await this.prisma.client.payoutEntitlement.findUniqueOrThrow({ where: { id }, select: { currentRequestId: true } });
      const done = await this.prisma.client.$transaction(async (tx) => {
        if (seen.currentRequestId) await tx.$queryRaw`SELECT id FROM "PayoutRequest" WHERE id = ${seen.currentRequestId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "PayoutEntitlement" WHERE id = ${id} FOR UPDATE`;
        const card = await tx.payoutEntitlement.findUniqueOrThrow({ where: { id } });
        return card.currentRequestId === seen.currentRequestId ? { value: await fn(tx, card) } : null; // moved to another request: lock that one
      }, { timeout: 30_000, maxWait: 10_000 });
      if (done) return done.value;
    }
    throw new AppError('CONFLICT', 'This card event is being changed by someone else. Try again.');
  }

  private async setState(tx: Tx, card: PayoutEntitlement, to: PayoutEntitlement['state'], reason: string, batchId?: string) {
    await tx.payoutEntitlement.update({ where: { id: card.id }, data: { state: to, reviewReason: to === 'UNDER_REVIEW' ? reason : null } });
    await tx.payoutEntitlementEvent.create({ data: { entitlementId: card.id, fromState: card.state, toState: to, batchId: batchId ?? null, reason } });
  }

  /** F-831: voids the unpaid payouts of a wrongly matched lead, in the caller's transaction; refuses when one is requested or paid. */
  async voidForWrongMatch(tx: Tx, leadId: string, actorUserId: string) {
    await tx.$queryRaw`SELECT id FROM "PayoutEntitlement" WHERE "leadId" = ${leadId} ORDER BY id FOR UPDATE`;
    const cards = await tx.payoutEntitlement.findMany({ where: { leadId, state: { not: 'VOID' } } });
    const blocked = wrongMatchBlock(cards);
    if (blocked) throw new AppError('CONFLICT', blocked);
    for (const c of cards) {
      // the key is unique per lead: give it back, so the lead's own bank application can still earn its payout
      await tx.payoutEntitlement.update({ where: { id: c.id }, data: { state: 'VOID', reviewReason: WRONG_MATCH_REASON, eventKey: `${c.eventKey}:void:${c.id}` } });
      await tx.payoutEntitlementEvent.create({ data: { entitlementId: c.id, fromState: c.state, toState: 'VOID', actorUserId, reason: WRONG_MATCH_REASON } });
    }
    return cards.map((c) => ({ id: c.id, kind: c.kind, advisorUserId: c.advisorUserId, state: c.state }));
  }

  /** An entitlement the bank put under review is active again: back into its request if it is still an item of one. */
  private async reopen(entitlementId: string, batchId: string, value: string) {
    await this.withCard(entitlementId, async (tx, card) => {
      if (card.state === 'PAID') {
        // F-830: note the recovery, or a second bank reversal looks like a repeat of the first and raises nothing.
        // The text must not start with "Correction after payment": F-606 lists exceptions by that prefix.
        const last = await tx.payoutEntitlementEvent.findFirst({ where: { entitlementId, fromState: 'PAID', toState: 'PAID' }, orderBy: { at: 'desc' } });
        if (last?.reason?.startsWith('Correction after payment')) await this.setState(tx, card, 'PAID', `Bank again reports card activation "${value}"`, batchId);
        return;
      }
      if (card.state !== 'UNDER_REVIEW') return;
      // still an active item of a request → back to RESERVED, or that request could never be approved or paid
      const inRequest = await tx.payoutRequestItem.findFirst({ where: { entitlementId, active: true }, select: { id: true } });
      await this.setState(tx, card, inRequest ? 'RESERVED' : 'ELIGIBLE_AVAILABLE', `Bank again reports card activation "${value}"`, batchId);
    });
  }

  /**
   * F-824 / F-825 (owner decisions: pay through KBS): the Advisor or Manager this lead's Advisor reported to WHEN THE
   * LEAD WAS CREATED gets a claimable share on the same activated card — one level only, never the Admin. It is a payable
   * item of its own: requested, approved and paid like any other, priced by the Admin.
   * Returns the id when one was created.
   */
  private async ensureReferral(lead: { id: string; publicRef: string; createdAt: Date; advisorUserId: string; reportingParentUserIdSnapshot: string; bankId: string; cardId: string }, batchId: string, value: string, misRowId: string | null): Promise<string | null> {
    const notify = async (ent: { id: string; advisorUserId: string }) => {
      const owner = await this.prisma.client.user.findUnique({ where: { id: lead.advisorUserId }, select: { fullName: true } });
      await this.notifications.notify({ recipientUserId: ent.advisorUserId, kind: 'PAYOUT_ELIGIBLE', title: 'Team card activated — request your share', body: `${lead.publicRef} (${owner?.fullName ?? 'your team'}): the bank reports the card as activated. Your share can be requested now.`, deepLink: { entityType: 'Lead', entityId: lead.id }, dedupeKey: `payout:eligible:${ent.id}` });
    };
    const existing = await this.prisma.client.payoutEntitlement.findFirst({ where: { leadId: lead.id, kind: 'REFERRAL', state: { not: 'VOID' } } });
    if (existing) {
      if (existing.state === 'UNDER_REVIEW' || existing.state === 'PAID') await this.reopen(existing.id, batchId, value);
      if (existing.evidenceBatchId === batchId) await notify(existing);
      return null;
    }
    if (lead.reportingParentUserIdSnapshot === lead.advisorUserId) return null;
    const referrer = await this.prisma.client.user.findUnique({ where: { id: lead.reportingParentUserIdSnapshot }, select: { id: true, role: true } });
    if (referrer?.role !== 'ADVISOR' && !(referrer?.role === 'MANAGER' && this.managerShareApplies(lead.createdAt))) return null;
    const [parent, owner] = await Promise.all([this.hierarchy.currentParentId(referrer.id), this.prisma.client.user.findUnique({ where: { id: lead.advisorUserId }, select: { fullName: true } })]);
    const ent = await this.createOnce(
      { kind: 'REFERRAL', leadId: lead.id, advisorUserId: referrer.id, reportingParentSnapshot: parent ?? (await this.hierarchy.adminUserId()), bankId: lead.bankId, cardId: lead.cardId, eventKey: `lead:${lead.id}:referral`, evidenceBatchId: batchId, evidenceMisRowId: misRowId, triggerFieldValue: value },
      `Referral share: card activated on a lead of ${owner?.fullName ?? 'a team Advisor'} (cardActivationStatus = "${value}")`,
    );
    if (!ent) return null;
    await notify(ent);
    return ent.id;
  }

  /** F-825: a Manager's share on older leads was settled outside KBS (F-822), so creating it here could pay it twice. */
  private managerShareApplies(leadCreatedAt: Date): boolean {
    const from = this.config.getString('payouts.managerShareFrom');
    return from !== null && leadCreatedAt >= new Date(`${from}T00:00:00+05:30`);
  }

  /** Correction handling: the bank no longer reports the card active → open entitlements go UNDER_REVIEW; PAID ones raise an exception event. */
  private async reviewLead(leadId: string, batchId: string, snap: Record<string, unknown>, tokens: string[]): Promise<string[]> {
    const ents = await this.prisma.client.payoutEntitlement.findMany({ where: { leadId, state: { in: [...OPEN_STATES, 'PAID'] } } });
    const current = this.activation(snap, tokens);
    if (current && activationBucket(current) === 'active') return [];
    const reviewed: string[] = [];
    for (const { id } of ents) {
      const raised = await this.withCard(id, async (tx, card) => {
        const reason = `Bank now reports card activation = ${current === null ? '(blank)' : `"${current}"`} (was "${card.triggerFieldValue}")`;
        if (card.state === 'PAID') {
          const last = await tx.payoutEntitlementEvent.findFirst({ where: { entitlementId: id }, orderBy: { at: 'desc' } });
          // identical re-import: exception already raised for this exact correction (MIS-08)
          if (!last?.reason?.includes(reason)) await raiseCorrectionAfterPayment(tx, { id, batchId, reason });
          return true;
        }
        if (!(OPEN_STATES as readonly string[]).includes(card.state)) return false;
        await this.setState(tx, card, 'UNDER_REVIEW', reason, batchId);
        return true;
      });
      if (raised) reviewed.push(id);
    }
    return reviewed;
  }

  /** Lazy hold release: PENDING_HOLD → ELIGIBLE_AVAILABLE once eligibleAt has passed (also run by the maintenance sweep). */
  async releaseHolds(where: { advisorUserId?: string | { in: string[] } } = {}) {
    const due = await this.prisma.client.payoutEntitlement.findMany({ where: { ...where, state: 'PENDING_HOLD', eligibleAt: { lte: new Date() } }, select: { id: true } });
    for (const d of due) await this.withCard(d.id, async (tx, card) => (card.state === 'PENDING_HOLD' ? this.setState(tx, card, 'ELIGIBLE_AVAILABLE', 'hold period elapsed') : undefined));
    return due.length;
  }

  /** Re-evaluate every matched lead of a bank (e.g. after a rule is approved later than the MIS was applied). Admin only. */
  async reevaluateBank(actor: Actor, bankId: string) {
    const snaps = await this.prisma.client.bankStatusSnapshot.findMany({ where: { bankId }, select: { leadId: true, lastMatchedBatchId: true } });
    let created = 0;
    let reviewed = 0;
    for (const s of snaps) {
      const r = await this.evaluateLead(s.leadId, s.lastMatchedBatchId);
      created += r.created.length;
      reviewed += r.reviewed.length;
    }
    return { leads: snaps.length, created, reviewed };
  }

  // ── ledger reads (REQ-17 §17.9: available = eligible − reserved − paid) ──
  private scope(actor: Actor, advisorId?: string) {
    if (actor.role === 'ADVISOR') return { advisorUserId: actor.userId };
    if (actor.role === 'MANAGER') {
      const mine = [...actor.teamUserIds, actor.userId]; // F-823: team + the Manager's own cards
      return { advisorUserId: advisorId ? (mine.includes(advisorId) ? advisorId : '__none__') : { in: mine } };
    }
    // RBAC-01: Accounts sees only card events whose request has both approvals
    if (actor.role === 'ACCOUNTS') return { ...(advisorId ? { advisorUserId: advisorId } : {}), requestItems: { some: { active: true, request: { state: { in: ['APPROVED', 'PAYMENT_RECORDED_PENDING_PROOF', 'PAID', 'ON_HOLD'] as never[] } } } } };
    return advisorId ? { advisorUserId: advisorId } : {};
  }

  async list(actor: Actor, q: EntitlementListQuery) {
    const scope = this.scope(actor, q.advisorId);
    await this.releaseHolds(scope.advisorUserId ? { advisorUserId: scope.advisorUserId } : {});
    const where = { ...scope, ...(q.state ? { state: q.state as never } : {}), ...(q.bankId ? { bankId: q.bankId } : {}), ...(q.leadId ? { leadId: q.leadId } : {}) };
    const [rows, total, groups] = await Promise.all([
      this.prisma.client.payoutEntitlement.findMany({ where, orderBy: [{ eligibleAt: 'desc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { lead: { select: { id: true, publicRef: true, customerFullName: true, advisor: { select: { id: true, fullName: true } } } }, bank: { select: { code: true, displayName: true } }, card: { select: { name: true } }, rule: { select: { name: true, triggerField: true } }, evidenceBatch: { select: { publicRef: true, uploadedAt: true } }, advisor: { select: { id: true, fullName: true } } } }),
      this.prisma.client.payoutEntitlement.count({ where }),
      this.prisma.client.payoutEntitlement.groupBy({ by: ['state'], where: { ...scope, ...(q.bankId ? { bankId: q.bankId } : {}) }, _count: { _all: true }, _sum: { amountInr: true } }),
    ]);
    const n = (s: string) => groups.find((g) => g.state === s)?._count._all ?? 0;
    const amt = (s: string) => (actor.role === 'ADVISOR' ? 0 : Number(groups.find((g) => g.state === s)?._sum.amountInr ?? 0)); // Advisor: totals only come from paid requests
    const counts = { pendingHold: n('PENDING_HOLD'), available: n('ELIGIBLE_AVAILABLE'), reserved: n('RESERVED'), paid: n('PAID'), underReview: n('UNDER_REVIEW'), void: n('VOID') };
    const amounts = { available: amt('ELIGIBLE_AVAILABLE'), reserved: amt('RESERVED'), paid: amt('PAID'), pendingHold: amt('PENDING_HOLD'), underReview: amt('UNDER_REVIEW') };
    const eligible = counts.pendingHold + counts.available + counts.reserved + counts.paid;
    return new Paginated(
      rows.map((e) => ({
        id: e.id,
        state: e.state,
        amountInr: actor.role === 'ADVISOR' ? 0 : Number(e.amountInr),
        eligibleAt: e.eligibleAt.toISOString(),
        triggerField: e.rule?.triggerField ?? 'cardActivationStatus',
        triggerFieldValue: e.triggerFieldValue,
        rule: e.rule ? { id: e.ruleId, name: e.rule.name, version: e.ruleVersion } : null,
        lead: e.lead,
        advisor: e.advisor,
        kind: e.kind, // F-824: REFERRAL = `advisor` is paid a share on a lead of `sourceAdvisor`
        sourceAdvisor: e.kind === 'REFERRAL' ? e.lead.advisor : null,
        bank: e.bank,
        card: e.card.name,
        evidence: payoutEvidence(actor, e),
        reviewReason: e.reviewReason,
        currentRequestId: e.currentRequestId,
        createdAt: e.createdAt.toISOString(),
      })),
      q.page,
      q.pageSize,
      total,
      { counts: { ...counts, eligible, availableToClaim: counts.available }, amounts },
    );
  }

  async events(actor: Actor, id: string) {
    const e = await this.prisma.client.payoutEntitlement.findUnique({ where: { id }, select: { advisorUserId: true } });
    if (!e) throw AppError.notFound('Entitlement');
    const ok = actor.role === 'ADMIN' || actor.role === 'ACCOUNTS' || e.advisorUserId === actor.userId || (actor.role === 'MANAGER' && actor.teamUserIds.includes(e.advisorUserId));
    if (!ok) throw AppError.notFound('Entitlement');
    const events = await this.prisma.client.payoutEntitlementEvent.findMany({ where: { entitlementId: id }, orderBy: { at: 'asc' } });
    return seesMisSource(actor) ? events : events.map((ev) => ({ ...ev, batchId: null }));
  }
}
