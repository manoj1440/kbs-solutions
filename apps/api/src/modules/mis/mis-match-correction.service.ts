import { misApplyTransaction } from '@kbs/db';
import type { BankMatchCorrectionBody, BankMatchCorrectionPreview, BankMatchCorrectionResult } from '@kbs/shared';
import { MIS_STATUS_FIELDS } from '@kbs/shared';
import { Injectable, Logger } from '@nestjs/common';

import type { Actor } from '../../common/actor';
import { AppError } from '../../common/errors/app-error';
import { RequestContextStore } from '../../common/request-context';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PayoutEligibilityService, wrongMatchBlock } from '../payouts/eligibility.service';

import { STALE_AFTER_MS } from './mis-jobs.service';
import { matchReferences, MisPipelineService, type RefValue } from './mis-pipeline.service';

type Tx = Parameters<Parameters<PrismaService['client']['$transaction']>[0]>[0];

const NO_MATCH = 'The bank has not confirmed a reference for this lead, so there is no match to correct.';

/**
 * F-831: the Admin takes a wrongly matched bank application off a lead. It never writes a bank value itself (INV-01): it clears
 * what came from the wrong rows and lets the normal apply put those rows where their reference now belongs.
 */
@Injectable()
export class MisMatchCorrectionService {
  private readonly log = new Logger(MisMatchCorrectionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly pipeline: MisPipelineService,
    private readonly eligibility: PayoutEligibilityService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  /**
   * The bank applications matched to a lead. One can carry two reference numbers: they belong together when a bank row holds
   * both. A lead can also carry two applications, its own and a wrong one. Rows can be gone after retention: then every
   * confirmed reference stands for itself.
   */
  private async applicationsOf(db: Pick<Tx, 'bankApplicationLinkage' | 'misRow'>, leadId: string) {
    const links = await db.bankApplicationLinkage.findMany({ where: { leadId, supersededAt: null }, orderBy: { at: 'asc' } });
    const rows = await db.misRow.findMany({ where: { matchedLeadId: leadId }, select: { id: true, referenceValues: true } });
    if (!links.some((l) => l.verificationStatus === 'VERIFIED_BY_MIS_MATCH')) return { rows, applications: [] };
    const onRow = rows.map((r) => links.filter((l) => ((r.referenceValues as unknown as RefValue[]) ?? []).some((x) => x.kind === l.referenceKind && x.value === l.referenceValue)));
    let applications: (typeof links)[] = [];
    for (const found of onRow.filter((f) => f.length)) {
      const joined = applications.filter((a) => a.some((l) => found.includes(l)));
      applications = [...applications.filter((a) => !joined.includes(a)), [...new Set([...joined.flat(), ...found])]];
    }
    if (!applications.length) applications = links.filter((l) => l.verificationStatus === 'VERIFIED_BY_MIS_MATCH').map((l) => [l]);
    return { rows, applications };
  }

  /** An upload being matched or applied holds the references it read, and could put the wrong status back. */
  private async uploadRunning(db: Pick<Tx, 'misImportBatch'>, bankId: string): Promise<string | null> {
    const alive = new Date(Date.now() - STALE_AFTER_MS);
    const running = await db.misImportBatch.findFirst({ where: { bankId, OR: [{ stage: 'APPLYING' }, { jobStatus: 'RUNNING', jobHeartbeatAt: { gte: alive } }, { jobStatus: 'QUEUED', jobQueuedAt: { gte: alive } }] }, select: { publicRef: true } });
    return running ? `A bank sheet of this bank is being processed (${running.publicRef}). Try again when it is done.` : null;
  }

  private async findTarget(db: Pick<Tx, 'lead'>, lead: { id: string; bankId: string }, publicRef: string) {
    const t = await db.lead.findUnique({ where: { publicRef }, include: { advisor: { select: { fullName: true } }, linkages: { where: { supersededAt: null, verificationStatus: 'VERIFIED_BY_MIS_MATCH' } }, entitlements: { where: { state: { not: 'VOID' } }, select: { id: true } } } });
    if (!t) return { problem: `No lead has the ID ${publicRef}.` };
    if (t.id === lead.id) return { problem: 'This is the lead you are correcting. Enter the other lead.' };
    if (t.bankId !== lead.bankId) return { problem: `${publicRef} is a lead for another bank.` };
    if (t.linkages.length || t.entitlements.length) return { problem: `${publicRef} already has its own bank match. Correct that one first.` };
    return { target: t };
  }

  async preview(leadId: string, toLead?: string): Promise<BankMatchCorrectionPreview> {
    const db = this.prisma.client;
    const lead = await db.lead.findUnique({ where: { id: leadId }, select: { id: true, bankId: true } });
    if (!lead) throw AppError.notFound('Lead');
    const [{ applications }, cards, running, found] = await Promise.all([
      this.applicationsOf(db, leadId),
      db.payoutEntitlement.findMany({ where: { leadId, state: { not: 'VOID' } }, orderBy: { createdAt: 'asc' }, include: { advisor: { select: { fullName: true } } } }),
      this.uploadRunning(db, lead.bankId),
      toLead ? this.findTarget(db, lead, toLead) : null,
    ]);
    return {
      blocked: (applications.length ? null : NO_MATCH) ?? wrongMatchBlock(cards) ?? running,
      applications: applications.map((a) => a.map((l) => ({ kind: l.referenceKind, value: l.referenceValue }))),
      payouts: cards.map((c) => ({ id: c.id, kind: c.kind, state: c.state, person: c.advisor.fullName })),
      target: found?.target ? { id: found.target.id, publicRef: found.target.publicRef, customer: found.target.customerFullName, advisor: found.target.advisor.fullName } : null,
      targetProblem: found?.problem ?? null,
    };
  }

  async correct(actor: Actor, leadId: string, body: BankMatchCorrectionBody): Promise<BankMatchCorrectionResult> {
    const lead = await this.prisma.client.lead.findUnique({ where: { id: leadId }, select: { id: true, publicRef: true, bankId: true } });
    if (!lead) throw AppError.notFound('Lead');
    const done = await misApplyTransaction(this.prisma.client, `correction:${leadId}`, async (tx: Tx) => {
      // same order as the apply (reference, status, payout), so the two wait for each other and never block for good
      await tx.$queryRaw`SELECT id FROM "BankApplicationLinkage" WHERE "leadId" = ${leadId} AND "supersededAt" IS NULL ORDER BY id FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "BankStatusSnapshot" WHERE "leadId" = ${leadId} FOR UPDATE`;
      const running = await this.uploadRunning(tx, lead.bankId);
      if (running) throw new AppError('CONFLICT', running);
      const { rows, applications } = await this.applicationsOf(tx, leadId);
      if (!applications.length) throw new AppError('CONFLICT', NO_MATCH);
      const named = body.reference ? applications.filter((a) => a.some((l) => l.referenceValue === body.reference)) : applications;
      const [wrong] = named;
      if (!wrong) throw new AppError('CONFLICT', 'That reference is no longer matched to this lead. Open the window again.');
      if (named.length > 1) throw new AppError('CONFLICT', 'This lead carries more than one bank application. Choose the reference that is wrong.');
      const found = body.toLead ? await this.findTarget(tx, lead, body.toLead) : null;
      if (found?.problem) throw new AppError('CONFLICT', found.problem);
      const target = found?.target ?? null;
      const voided = await this.eligibility.voidForWrongMatch(tx, leadId, actor.userId);

      const status = await tx.bankStatusSnapshot.findUnique({ where: { leadId } });
      const history = await tx.bankStatusHistory.findMany({ where: { leadId, changeKind: { in: ['SET', 'CHANGED'] } }, orderBy: { importedAt: 'asc' }, select: { batchId: true, field: true, oldValue: true, newValue: true, importedAt: true, reportedEventDate: true } });
      await tx.bankStatusHistory.deleteMany({ where: { leadId } });
      await tx.bankStatusSnapshot.deleteMany({ where: { leadId } });

      const ids = wrong.map((l) => l.id);
      if (target) {
        await tx.bankApplicationLinkage.deleteMany({ where: { id: { in: ids } } }); // one row per reference: its slot goes to the right lead
        await tx.bankApplicationLinkage.updateMany({ where: { leadId: target.id, supersededAt: null, referenceKind: { in: wrong.map((l) => l.referenceKind) } }, data: { supersededAt: new Date() } });
        await tx.bankApplicationLinkage.createMany({ data: wrong.map((l) => ({ leadId: target.id, bankId: l.bankId, referenceKind: l.referenceKind, referenceValue: l.referenceValue, source: 'MIS_RESOLVED_BY_ADMIN' as const, verificationStatus: 'UNVERIFIED' as const, enteredByUserId: actor.userId })) });
      } else {
        await tx.bankApplicationLinkage.updateMany({ where: { id: { in: ids } }, data: { supersededAt: new Date(), verificationStatus: 'REJECTED' } });
      }
      // what stays is confirmed again when its own rows are applied; a reference no bank row carried was only confirmed along
      await tx.bankApplicationLinkage.updateMany({ where: { leadId, supersededAt: null, verificationStatus: 'VERIFIED_BY_MIS_MATCH' }, data: { verificationStatus: 'UNVERIFIED' } });

      const rowIds = rows.map((r) => r.id);
      await tx.misRow.updateMany({ where: { id: { in: rowIds } }, data: { appliedAt: null, staleReport: false, applyNote: null } });
      const [linkages, interests] = await Promise.all([this.pipeline.linkageMap(lead.bankId, tx), this.pipeline.interestMap(lead.bankId, tx)]);
      await this.pipeline.saveMatches(rows.map((r) => ({ id: r.id, ...matchReferences((r.referenceValues as unknown as RefValue[]) ?? [], linkages, interests) })), undefined, tx);

      // Saved with the change: this is the only copy of what was removed. The raw row stays out: it holds another customer's
      // details, and the upload keeps it anyway.
      const values = status as unknown as Record<string, string | null> | null;
      const movedTo = target?.publicRef ?? null;
      await this.audit.record({
        action: 'lead.bankMatchCorrected',
        entityType: 'Lead',
        entityId: leadId,
        before: {
          references: wrong.map((l) => ({ kind: l.referenceKind, value: l.referenceValue, source: l.source, enteredByUserId: l.enteredByUserId, at: l.at.toISOString() })),
          status: values ? Object.fromEntries(MIS_STATUS_FIELDS.map((f) => [f, values[f] ?? null])) : null,
          history: history.map((h) => ({ ...h, importedAt: h.importedAt.toISOString(), reportedEventDate: h.reportedEventDate?.toISOString() ?? null })),
          misRowIds: rowIds,
          payouts: voided.map((v) => ({ id: v.id, state: v.state })),
        },
        after: { movedTo, payoutsVoided: voided.length },
        reason: body.reason,
      }, tx);
      return { movedTo, voided, correctionId: wrong[0]!.id };
    }, { timeout: 30_000, maxWait: 10_000 });
    RequestContextStore.audit({ recorded: true });

    // The correction is saved. If the rows cannot be applied now, the next upload of this bank applies them.
    let waitingForNextUpload = false;
    try {
      await this.pipeline.applyWaitingRows(actor, lead.bankId);
    } catch (e) {
      waitingForNextUpload = true;
      this.log.error({ leadId, err: (e as Error).message }, 'bank rows not applied after a match correction');
    }
    try {
      const who = await this.notifications.leadAudience(leadId);
      await this.notifications.notifyMany([...new Set([who.advisorUserId, who.managerUserId, ...done.voided.map((v) => v.advisorUserId)])], {
        kind: 'MIS_CHANGED',
        title: 'Bank status corrected',
        body: `${lead.publicRef}: a bank status shown on this lead belonged to another application and was removed.${done.voided.length ? ' The unpaid payout from it was cancelled.' : ''}`,
        deepLink: { entityType: 'Lead', entityId: leadId },
        dedupeKey: `lead.bankMatchCorrected:${done.correctionId}`,
      });
    } catch (e) {
      this.log.error({ leadId, err: (e as Error).message }, 'message about a match correction not sent');
    }
    return { movedTo: done.movedTo, payoutsVoided: done.voided.length, waitingForNextUpload };
  }
}
