import { MIS_APPLY_SET_LOCAL, withMisApplyContext } from '@kbs/db';
import { isBlankBankValue, maskName, MIS_DATE_FIELDS, MIS_NOTIFY_FIELD_LABEL, misChangeBody, MIS_PII_FIELDS, MIS_STATUS_FIELDS, MIS_TEXT_FIELDS, type MisResolveBody } from '@kbs/shared';
import { Injectable, Logger } from '@nestjs/common';

import type { Actor } from '../../common/actor';
import { AppError } from '../../common/errors/app-error';
import { holdsShareOnLead } from '../../common/lead-access';
import { seesMisSource } from '../../common/mis-source';
import { RequestContextStore } from '../../common/request-context';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ConfigService } from '../config/config.service';
import { NotificationsService } from '../notifications/notifications.service';
import { assertReferenceMovable, PayoutEligibilityService } from '../payouts/eligibility.service';

import { reportDayOf } from './mis-dates';

export type RefKind = 'APPLICATION_NO' | 'APPLICATION_REFERENCE_NUMBER' | 'OTHER';
export interface RefValue {
  kind: RefKind;
  value: string;
}
type MatchState = 'PENDING' | 'MATCHED' | 'UNMATCHED' | 'CONFLICT' | 'INVALID' | 'DUPLICATE_IN_BATCH' | 'IGNORED';

/** Which snapshot fields count as payout triggers for retroactive review (F-606). */
const PAYOUT_TRIGGER_FIELDS = new Set<string>(['finalDecision', 'cardActivationStatus']);

/**
 * F-504 matcher (pure): exact (bank, kind, value) lookups only. Never name/mobile/PAN/date/similarity.
 * `linkages` maps "kind|value" → leadId for the batch's bank.
 */
export function matchRow(refs: RefValue[], linkages: Map<string, string>): { state: MatchState; leadId: string | null; explanation: string } {
  const hits = refs.map((r) => ({ r, leadId: linkages.get(`${r.kind}|${r.value}`) ?? null }));
  const leads = [...new Set(hits.map((h) => h.leadId).filter((x): x is string => Boolean(x)))];
  if (leads.length === 1) {
    const via = hits.filter((h) => h.leadId).map((h) => `${h.r.kind}=${h.r.value}`).join(', ');
    return { state: 'MATCHED', leadId: leads[0] as string, explanation: `Exact reference match on ${via}.` };
  }
  if (leads.length === 0) return { state: 'UNMATCHED', leadId: null, explanation: `No lead carries ${refs.map((r) => `${r.kind}=${r.value}`).join(' or ')}.` };
  return { state: 'CONFLICT', leadId: null, explanation: `REFERENCE_DISAGREEMENT: ${hits.filter((h) => h.leadId).map((h) => `${h.r.kind}=${h.r.value}`).join(' and ')} point to different leads.` };
}

type Db = Pick<PrismaService['client'], 'bankApplicationLinkage' | 'callingInterest' | '$executeRaw'>;

interface RowMatch {
  state: MatchState;
  leadId: string | null;
  interestId: string | null;
  explanation: string;
}

/** A lead first; A21: no lead carries it → a Telecaller's calling interest may (exact reference only, INV-08). */
export function matchReferences(refs: RefValue[], linkages: Map<string, string>, interests: Map<string, string>): RowMatch {
  const lead = matchRow(refs, linkages);
  if (lead.state !== 'UNMATCHED') return { ...lead, interestId: null };
  const interest = matchRow(refs, interests);
  if (interest.state === 'UNMATCHED') return { ...lead, interestId: null };
  return { state: interest.state, leadId: null, interestId: interest.leadId, explanation: interest.explanation.replace(/lead/g, 'calling interest') };
}

/** F-503 preview + F-504 match/resolve + F-505 apply. `apply()` is the ONLY code path that writes bank status (INV-01). */
/** F-508: progress callback (phase, rows done, rows total); callers throttle. */
export type MisProgress = (phase: 'match' | 'apply' | 'payouts', done: number, total: number) => Promise<void> | void;

export const PREVIEW_STAGES = ['MAPPED', 'PREVIEWED'] as const;
export const APPLY_STAGES = ['PREVIEWED', 'MAPPED', 'APPLYING', 'FAILED'] as const;

@Injectable()
export class MisPipelineService {
  private readonly log = new Logger(MisPipelineService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly notifications: NotificationsService,
    private readonly eligibility: PayoutEligibilityService,
  ) {}

  private blankTokens(): string[] {
    return this.config.getJson<string[]>('mis.blankValueTokens') ?? ['', '#N/A', 'N/A', 'NA', '-', '#REF!', 'NULL'];
  }

  async linkageMap(bankId: string, db: Db = this.prisma.client): Promise<Map<string, string>> {
    const rows = await db.bankApplicationLinkage.findMany({ where: { bankId, supersededAt: null, verificationStatus: { not: 'REJECTED' } }, select: { referenceKind: true, referenceValue: true, leadId: true } });
    return new Map(rows.map((l) => [`${l.referenceKind}|${l.referenceValue}`, l.leadId]));
  }

  /** A21: "kind|value" → callingInterestId for references Telecallers entered on their interests (same exact-match rule). */
  async interestMap(bankId: string, db: Db = this.prisma.client): Promise<Map<string, string>> {
    const rows = await db.callingInterest.findMany({ where: { bankReferenceBankId: bankId, bankReferenceValue: { not: null } }, select: { id: true, bankReferenceKind: true, bankReferenceValue: true } });
    return new Map(rows.map((i) => [`${i.bankReferenceKind}|${i.bankReferenceValue}`, i.id]));
  }

  /** Runs matching for every row that is not already resolved (MATCHED by Admin / IGNORED keep their state). */
  async match(batchId: string, onProgress?: MisProgress) {
    const batch = await this.prisma.client.misImportBatch.findUniqueOrThrow({ where: { id: batchId } });
    // FAILED = an apply that stopped part-way (F-508 retry): re-match only rows not yet applied
    if (![...PREVIEW_STAGES, 'FAILED'].includes(batch.stage as never)) throw new AppError('MIS_BATCH_STAGE_INVALID', `Batch is ${batch.stage}; matching runs on MAPPED/PREVIEWED batches.`);
    const linkages = await this.linkageMap(batch.bankId);
    const interests = await this.interestMap(batch.bankId);
    const rows = await this.prisma.client.misRow.findMany({ where: { batchId, matchState: { in: ['PENDING', 'MATCHED', 'UNMATCHED', 'CONFLICT'] }, resolution: null, appliedAt: null }, select: { id: true, referenceValues: true, mapped: true } });
    // divergent duplicates: same reference on ≥2 rows with different mapped status values
    const byRef = new Map<string, { id: string; sig: string }[]>();
    for (const r of rows) {
      const refs = (r.referenceValues as unknown as RefValue[]) ?? [];
      const m = (r.mapped as Record<string, string>) ?? {};
      const sig = MIS_STATUS_FIELDS.map((f) => m[f] ?? '').join('|');
      for (const ref of refs) {
        const k = `${ref.kind}|${ref.value}`;
        byRef.set(k, [...(byRef.get(k) ?? []), { id: r.id, sig }]);
      }
    }
    const divergent = new Set<string>();
    for (const [, list] of byRef) if (new Set(list.map((l) => l.sig)).size > 1) list.forEach((l) => divergent.add(l.id));
    const results = rows.map((r) => ({ id: r.id, ...(divergent.has(r.id) ? { state: 'CONFLICT' as MatchState, leadId: null, interestId: null, explanation: 'DUPLICATE_IN_BATCH_DIVERGENT: the same reference appears on several rows with different status values.' } : matchReferences((r.referenceValues as unknown as RefValue[]) ?? [], linkages, interests)) }));
    await this.saveMatches(results, (done) => onProgress?.('match', done, rows.length));
    return { rows: rows.length, matched: results.filter((r) => r.state === 'MATCHED').length };
  }

  /** One statement per 500 rows: one per row takes minutes for a full sheet when the database is in another region. */
  async saveMatches(results: (RowMatch & { id: string })[], onSaved?: (done: number) => Promise<void> | void, db: Db = this.prisma.client) {
    for (let i = 0; i < results.length; i += 500) {
      const part = results.slice(i, i + 500);
      await db.$executeRaw`
        UPDATE "MisRow" r
        SET "matchState" = v.state::"MisRowMatchState", "matchedLeadId" = v.lead, "matchedCallingInterestId" = v.interest, "matchExplanation" = v.why
        FROM unnest(${part.map((r) => r.id)}::text[], ${part.map((r) => r.state)}::text[], ${part.map((r) => r.leadId)}::text[], ${part.map((r) => r.interestId)}::text[], ${part.map((r) => r.explanation)}::text[]) AS v(id, state, lead, interest, why)
        WHERE r.id = v.id AND r."appliedAt" IS NULL`;
      await onSaved?.(i + part.length);
    }
  }

  /**
   * F-830: a reference typed after its sheet was applied. The row stayed UNMATCHED and nothing looked at it again, so the lead
   * never got its status or payout. The next apply for the bank matches those rows first, oldest report first. It is tied to the
   * Admin's apply and not to saving the reference, or an Advisor could try out numbers and see at once which ones the bank knows.
   */
  private async applyLateReferences(actor: Actor, bankId: string, currentBatchId: string) {
    const [linkages, interests, newLinkages, newInterests] = await Promise.all([
      this.linkageMap(bankId),
      this.interestMap(bankId),
      this.prisma.client.bankApplicationLinkage.findMany({ where: { bankId, supersededAt: null, verificationStatus: 'UNVERIFIED' }, select: { referenceValue: true } }),
      this.prisma.client.callingInterest.findMany({ where: { bankReferenceBankId: bankId, bankReferenceValue: { not: null }, bankReferenceVerified: false }, select: { bankReferenceValue: true } }),
    ]);
    // start from the few unconfirmed references: a bank's sheets hold far more rows than KBS has leads
    const values = [...new Set([...newLinkages.map((l) => l.referenceValue), ...newInterests.flatMap((i) => i.bankReferenceValue ?? [])])];
    if (values.length) {
      const late = await this.prisma.client.$queryRaw<{ id: string; referenceValues: RefValue[] }[]>`
        SELECT r.id, r."referenceValues"
        FROM "MisRow" r JOIN "MisImportBatch" b ON b.id = r."batchId"
        WHERE b."bankId" = ${bankId} AND b.stage = 'APPLIED' AND b.id <> ${currentBatchId}
          AND r."matchState" = 'UNMATCHED' AND r."appliedAt" IS NULL AND jsonb_typeof(r."referenceValues") = 'array'
          AND EXISTS (SELECT 1 FROM jsonb_array_elements(r."referenceValues") e WHERE e->>'value' = ANY(${values}::text[]))`;
      await this.saveMatches(late.map((r) => ({ id: r.id, ...matchReferences(r.referenceValues, linkages, interests) })).filter((r) => r.state !== 'UNMATCHED'));
    }
    await this.applyWaitingRows(actor, bankId, currentBatchId);
  }

  /** Rows of finished uploads that are matched but not applied: a late reference, a corrected match (F-831) or a run that stopped. Oldest report first. */
  async applyWaitingRows(actor: Actor, bankId: string, exceptBatchId?: string) {
    const batches = (await this.prisma.client.misImportBatch.findMany({ where: { bankId, stage: 'APPLIED', ...(exceptBatchId ? { id: { not: exceptBatchId } } : {}), rows: { some: { appliedAt: null, matchState: 'MATCHED' } } }, select: { id: true, reportDate: true, uploadedAt: true } }))
      .sort((a, b) => reportDayOf(a).localeCompare(reportDayOf(b)) || a.uploadedAt.getTime() - b.uploadedAt.getTime());
    for (const b of batches) {
      const ready = await this.prisma.client.misRow.findMany({ where: { batchId: b.id, matchState: 'MATCHED', appliedAt: null }, select: { id: true } });
      if (ready.length) await this.apply(actor, b.id, { onlyRowIds: ready.map((r) => r.id) });
    }
  }

  /** F-503: dry-run match + anomaly report; never returns PII unmasked. */
  async preview(batchId: string, opts: { onProgress?: MisProgress } = {}) {
    await this.match(batchId, opts.onProgress);
    const batch = await this.prisma.client.misImportBatch.findUniqueOrThrow({ where: { id: batchId }, include: { profile: { select: { knownValues: true } } } });
    const rows = await this.prisma.client.misRow.findMany({ where: { batchId }, select: { id: true, sourceRowNumber: true, matchState: true, matchExplanation: true, mapped: true, referenceValues: true, matchedLeadId: true } });
    const blankTokens = this.blankTokens();
    const known = ((batch.profile.knownValues as Record<string, string[]> | null) ?? {}) as Record<string, string[]>;
    const counts: Record<string, number> = {};
    const blank: Record<string, number> = {};
    const newValues: Record<string, string[]> = {};
    const refCount = new Map<string, number>();
    for (const r of rows) {
      counts[r.matchState] = (counts[r.matchState] ?? 0) + 1;
      const m = (r.mapped as Record<string, string>) ?? {};
      for (const f of MIS_TEXT_FIELDS) {
        if (!(f in m)) continue;
        const v = m[f] ?? '';
        if (isBlankBankValue(v, blankTokens)) blank[f] = (blank[f] ?? 0) + 1;
        else if (!MIS_PII_FIELDS.includes(f) && known[f] && !known[f].includes(v)) newValues[f] = [...new Set([...(newValues[f] ?? []), v])];
      }
      for (const ref of (r.referenceValues as unknown as RefValue[]) ?? []) refCount.set(`${ref.kind}|${ref.value}`, (refCount.get(`${ref.kind}|${ref.value}`) ?? 0) + 1);
    }
    const duplicateReferences = [...refCount.entries()].filter(([, n]) => n > 1).map(([k, n]) => ({ reference: k.replace('|', '='), rows: n }));
    const sample = (state: MatchState) =>
      rows
        .filter((r) => r.matchState === state)
        .slice(0, 20)
        .map((r) => ({ id: r.id, row: r.sourceRowNumber, customer: maskName(((r.mapped as Record<string, string>) ?? {}).customerName) ?? '', references: (r.referenceValues as unknown as RefValue[]) ?? [], explanation: r.matchExplanation }));
    const preview = {
      generatedAt: new Date().toISOString(),
      totals: { rows: rows.length, ...counts },
      referenceCoverage: rows.length ? Math.round(((rows.length - (counts.INVALID ?? 0)) / rows.length) * 100) : 0,
      blankStatusCounts: blank,
      newValues,
      duplicateReferences,
      samples: { unmatched: sample('UNMATCHED'), conflicts: sample('CONFLICT'), matched: sample('MATCHED') },
    };
    const existing = (batch.preview as Record<string, unknown> | null) ?? {};
    await this.prisma.client.misImportBatch.update({ where: { id: batchId }, data: { stage: 'PREVIEWED', preview: { ...existing, report: preview } as object } });
    RequestContextStore.audit({ entityId: batchId, after: { stage: 'PREVIEWED', totals: preview.totals } });
    return preview;
  }

  // ── F-504 resolution ──
  async resolve(actor: Actor, rowId: string, body: MisResolveBody) {
    const row = await this.prisma.client.misRow.findUnique({ where: { id: rowId }, include: { batch: { select: { id: true, bankId: true, stage: true } } } });
    if (!row) throw AppError.notFound('MIS row');
    if (row.batch.stage === 'APPLYING') throw new AppError('MIS_BATCH_STAGE_INVALID', 'Batch is being applied.');
    const before = { matchState: row.matchState, matchedLeadId: row.matchedLeadId };
    if (body.action === 'IGNORE') {
      await this.prisma.client.misRow.update({ where: { id: rowId }, data: { matchState: 'IGNORED', matchedLeadId: null, resolution: `IGNORE: ${body.reason}`, reviewedByUserId: actor.userId, reviewedAt: new Date() } });
    } else if (body.action === 'PREFER_ROW') {
      const other = await this.prisma.client.misRow.findUnique({ where: { id: body.rowId } });
      if (!other || other.batchId !== row.batchId) throw new AppError('VALIDATION_FAILED', 'rowId must be another row of the same batch.');
      // the preferred row goes back through matching; this row is ignored
      await this.prisma.client.$transaction([
        this.prisma.client.misRow.update({ where: { id: rowId }, data: { matchState: 'IGNORED', matchedLeadId: null, resolution: `PREFER_ROW ${other.sourceRowNumber}: ${body.reason}`, reviewedByUserId: actor.userId, reviewedAt: new Date() } }),
        this.prisma.client.misRow.update({ where: { id: other.id }, data: { matchState: 'PENDING', resolution: `PREFERRED over row ${row.sourceRowNumber}: ${body.reason}`, reviewedByUserId: actor.userId, reviewedAt: new Date() } }),
      ]);
      const linkages = await this.linkageMap(row.batch.bankId);
      const res = matchRow(((other.referenceValues as unknown as RefValue[]) ?? []), linkages);
      await this.prisma.client.misRow.update({ where: { id: other.id }, data: { matchState: res.state, matchedLeadId: res.leadId, matchExplanation: res.explanation } });
      if (row.batch.stage === 'APPLIED' && res.state === 'MATCHED') await this.apply(actor, row.batch.id, { onlyRowIds: [other.id] });
    } else {
      const lead = await this.prisma.client.lead.findUnique({ where: { id: body.leadId } });
      if (!lead || lead.bankId !== row.batch.bankId) throw new AppError('VALIDATION_FAILED', 'Lead must belong to the same bank as the batch.');
      const ref = ((row.referenceValues as unknown as RefValue[]) ?? []).find((r) => r.kind === body.referenceKind);
      if (!ref) throw new AppError('VALIDATION_FAILED', `This row has no ${body.referenceKind} reference.`);
      const clash = await this.prisma.client.bankApplicationLinkage.findUnique({ where: { bankId_referenceKind_referenceValue: { bankId: row.batch.bankId, referenceKind: ref.kind, referenceValue: ref.value } } });
      if (clash && clash.leadId !== lead.id && !clash.supersededAt) throw new AppError('CONFLICT', 'That reference is already linked to another lead; supersede it there first.');
      if (clash && clash.leadId !== lead.id) await assertReferenceMovable(this.prisma.client, clash.leadId, clash);
      const replaced = await this.prisma.client.bankApplicationLinkage.findFirst({ where: { leadId: lead.id, referenceKind: ref.kind, supersededAt: null, referenceValue: { not: ref.value } }, select: { verificationStatus: true } });
      if (replaced) await assertReferenceMovable(this.prisma.client, lead.id, replaced);
      await this.prisma.client.$transaction(async (tx) => {
        if (clash) await tx.bankApplicationLinkage.delete({ where: { id: clash.id } });
        await tx.bankApplicationLinkage.updateMany({ where: { leadId: lead.id, referenceKind: ref.kind, supersededAt: null }, data: { supersededAt: new Date() } });
        await tx.bankApplicationLinkage.create({ data: { leadId: lead.id, bankId: row.batch.bankId, referenceKind: ref.kind, referenceValue: ref.value, source: 'MIS_RESOLVED_BY_ADMIN', verificationStatus: 'VERIFIED_BY_MIS_MATCH', enteredByUserId: actor.userId } });
        await tx.misRow.update({ where: { id: rowId }, data: { matchState: 'MATCHED', matchedLeadId: lead.id, matchExplanation: `Linked by Admin via ${ref.kind}=${ref.value}.`, resolution: `LINK_TO_LEAD ${lead.publicRef}: ${body.reason}`, reviewedByUserId: actor.userId, reviewedAt: new Date() } });
      });
      // an APPLIED batch re-applies just this row
      if (row.batch.stage === 'APPLIED') await this.apply(actor, row.batch.id, { onlyRowIds: [rowId] });
    }
    const after = await this.prisma.client.misRow.findUniqueOrThrow({ where: { id: rowId }, select: { matchState: true, matchedLeadId: true } });
    RequestContextStore.audit({ entityId: rowId, before, after, reason: body.reason });
    return after;
  }

  // ── F-505 apply ──
  /**
   * Per MATCHED row, per mapped field: compare with the snapshot → history row (SET / CHANGED / CONFIRMED_SAME / REPORTED_BLANK);
   * snapshot updated only for non-blank values (or blankOverwrites). Row-level `appliedAt` makes retries resume; identical
   * re-processing writes no new history because the (leadId, batchId, field) unique already exists.
   *
   * MIS-ORDER (REQ-23 §23.4): a row whose batch has an OLDER report day than the batch that last set the lead's snapshot is a
   * stale report — the snapshot, its freshness markers and the history stay untouched; the row is marked `staleReport` and
   * produces no notification, no payout evaluation and no entitlement review. Equal days: the later upload wins, as before.
   */
  async apply(actor: Actor, batchId: string, opts: { onlyRowIds?: string[]; onProgress?: MisProgress } = {}) {
    const batch = await this.prisma.client.misImportBatch.findUniqueOrThrow({ where: { id: batchId }, include: { profile: true } });
    if (!opts.onlyRowIds && !(APPLY_STAGES as readonly string[]).includes(batch.stage)) throw new AppError('MIS_BATCH_STAGE_INVALID', `Batch is ${batch.stage}.`);
    if (!opts.onlyRowIds && batch.stage !== 'APPLYING') await this.match(batchId, opts.onProgress);
    await this.prisma.client.misImportBatch.update({ where: { id: batchId }, data: opts.onlyRowIds ? {} : { stage: 'APPLYING', error: null } });
    if (!opts.onlyRowIds) await this.applyLateReferences(actor, batch.bankId, batchId);
    const blankTokens = this.blankTokens();
    const matchedRows = await this.prisma.client.misRow.findMany({ where: { batchId, matchState: 'MATCHED', appliedAt: null, ...(opts.onlyRowIds ? { id: { in: opts.onlyRowIds } } : {}) }, orderBy: { sourceRowNumber: 'asc' } });
    const rows = matchedRows.filter((r) => r.matchedLeadId);
    const interestRows = matchedRows.filter((r) => !r.matchedLeadId && r.matchedCallingInterestId);
    let updatedChanged = 0;
    let updatedNoChange = 0;
    let staleSkipped = 0;
    const batchDay = reportDayOf(batch);
    /** Non-null when `last` (the batch that set the status on file) reports a later day than this batch. */
    const staleNote = (last: { id: string; publicRef: string; reportDate: Date | null; uploadedAt: Date } | null | undefined): string | null => {
      if (!last || last.id === batchId) return null;
      const onFile = reportDayOf(last);
      return batchDay < onFile ? `STALE_REPORT: this report is for ${batchDay}; the status on file comes from ${last.publicRef} (${onFile}). Bank values were not changed.` : null;
    };

    let done = 0;
    await withMisApplyContext(batchId, async () => {
      for (const row of rows) {
        const leadId = row.matchedLeadId as string;
        const mapped = (row.mapped as Record<string, string>) ?? {};
        const dates = (row.mappedDates as Record<string, { text: string; iso: string | null }>) ?? {};
        let stale = false;
        await this.prisma.client.$transaction(async (tx) => {
          // F-831: the match may have been corrected since it was read. Locking the reference makes a correction and this
          // row wait for each other; a row whose reference left the lead is not applied to it.
          const refs = (row.referenceValues as unknown as RefValue[]) ?? [];
          const held = await tx.$queryRaw<{ kind: string; value: string }[]>`SELECT "referenceKind"::text AS kind, "referenceValue" AS value FROM "BankApplicationLinkage" WHERE "leadId" = ${leadId} AND "supersededAt" IS NULL ORDER BY id FOR UPDATE`;
          if (!held.some((h) => refs.some((r) => r.kind === h.kind && r.value === h.value))) {
            await tx.misRow.updateMany({ where: { id: row.id, matchedLeadId: leadId, appliedAt: null }, data: { matchState: 'UNMATCHED', matchedLeadId: null, matchExplanation: 'The reference no longer belongs to the lead it matched.' } });
            return;
          }
          // claim the row: of two applies running at once only one processes it
          const claimed = await tx.misRow.updateMany({ where: { id: row.id, appliedAt: null }, data: { appliedAt: new Date() } });
          if (!claimed.count) return;
          // F-903: the database trigger accepts bank-status writes only when this transaction declares the MIS apply
          await tx.$executeRawUnsafe(MIS_APPLY_SET_LOCAL);
          const snap = await tx.bankStatusSnapshot.findUnique({ where: { leadId }, include: { lastMatchedBatch: { select: { id: true, publicRef: true, reportDate: true, uploadedAt: true } } } });
          const note = staleNote(snap?.lastMatchedBatch);
          if (note) {
            // older report than the status on file: no snapshot / history write at all, only the row's own outcome
            await tx.misRow.update({ where: { id: row.id }, data: { staleReport: true, applyNote: note } });
            stale = true;
            return;
          }
          const textUpdates: Record<string, string | null> = {};
          const dateUpdates: Record<string, Date | null> = {};
          const history: Array<{ field: string; oldValue: string | null; newValue: string | null; changeKind: 'SET' | 'CHANGED' | 'CONFIRMED_SAME' | 'REPORTED_BLANK'; reportedEventDate: Date | null }> = [];
          const reportedDate = dates.finalDecisionDate?.iso ? new Date(dates.finalDecisionDate.iso) : dates.creationDateTime?.iso ? new Date(dates.creationDateTime.iso) : null;
          for (const f of MIS_TEXT_FIELDS) {
            if (!(f in mapped) || MIS_PII_FIELDS.includes(f)) continue; // PII columns stay in rawLatest only
            const raw = mapped[f] ?? '';
            const old = (snap as Record<string, unknown> | null)?.[f] as string | null | undefined;
            if (isBlankBankValue(raw, blankTokens)) {
              history.push({ field: f, oldValue: old ?? null, newValue: null, changeKind: 'REPORTED_BLANK', reportedEventDate: reportedDate });
              if (batch.profile.blankOverwrites && old) {
                textUpdates[f] = null;
              }
              continue;
            }
            const v = raw.trim();
            if (old === undefined || old === null) {
              history.push({ field: f, oldValue: null, newValue: v, changeKind: 'SET', reportedEventDate: reportedDate });
              textUpdates[f] = v;
            } else if (old !== v) {
              history.push({ field: f, oldValue: old, newValue: v, changeKind: 'CHANGED', reportedEventDate: reportedDate });
              textUpdates[f] = v;
            } else history.push({ field: f, oldValue: old, newValue: v, changeKind: 'CONFIRMED_SAME', reportedEventDate: reportedDate });
          }
          const dateCol: Record<string, string> = { creationDateTime: 'bankCreationDateTime', creationDate: 'bankCreationDate', finalDecisionDate: 'finalDecisionDate', vkycConsentDate: 'vkycConsentDate', vkycExpiryDate: 'vkycExpiryDate' };
          for (const f of MIS_DATE_FIELDS) {
            if (!(f in dates)) continue;
            const iso = dates[f]?.iso ?? null;
            if (iso) dateUpdates[dateCol[f] as string] = new Date(iso);
          }
          const data = { ...textUpdates, ...dateUpdates, rawLatest: row.raw as object, lastMatchedBatchId: batchId, lastMatchedAt: batch.uploadedAt };
          if (snap) await tx.bankStatusSnapshot.update({ where: { leadId }, data });
          else await tx.bankStatusSnapshot.create({ data: { leadId, bankId: batch.bankId, firstMatchedAt: batch.uploadedAt, ...data } });
          // one insert, not one per field: ~35 round trips to a database in another region outlast the transaction
          await tx.bankStatusHistory.createMany({ data: history.map((h) => ({ leadId, batchId, misRowId: row.id, ...h, importedAt: batch.uploadedAt, uploaderUserId: batch.uploaderUserId })), skipDuplicates: true });
          // verify the linkage that matched (F-407 §3)
          await tx.bankApplicationLinkage.updateMany({ where: { leadId, bankId: batch.bankId, supersededAt: null, verificationStatus: 'UNVERIFIED' }, data: { verificationStatus: 'VERIFIED_BY_MIS_MATCH' } });
        }, { timeout: 30_000, maxWait: 10_000 });
        if (stale) staleSkipped++;
        await opts.onProgress?.('apply', ++done, rows.length);
      }

      for (const row of interestRows) {
        const outcome = await this.applyInterestRow(batch, row, blankTokens, staleNote);
        if (outcome === 'stale') staleSkipped++;
        else if (outcome === 'changed') updatedChanged++;
        else updatedNoChange++;
        await opts.onProgress?.('apply', ++done, matchedRows.length);
      }

      // FULL_SNAPSHOT: leads matched by an earlier batch of this bank but absent now → ABSENT_FROM_BATCH (values untouched)
      if (!opts.onlyRowIds && batch.profile.snapshotMode === 'FULL_SNAPSHOT') {
        const present = new Set((await this.prisma.client.misRow.findMany({ where: { batchId, matchState: 'MATCHED' }, select: { matchedLeadId: true } })).map((r) => r.matchedLeadId));
        const others = await this.prisma.client.bankStatusSnapshot.findMany({ where: { bankId: batch.bankId, lastMatchedBatchId: { not: batchId } }, select: { leadId: true, lastMatchedBatch: { select: { id: true, publicRef: true, reportDate: true, uploadedAt: true } } } });
        for (const o of others) {
          if (present.has(o.leadId)) continue;
          // MIS-ORDER: an older report says nothing about a lead whose status comes from a newer one
          if (staleNote(o.lastMatchedBatch)) continue;
          await this.prisma.client.$transaction(async (tx) => {
            await tx.$executeRawUnsafe(MIS_APPLY_SET_LOCAL);
            await tx.bankStatusHistory.upsert({ where: { leadId_batchId_field: { leadId: o.leadId, batchId, field: '*' } }, create: { leadId: o.leadId, batchId, field: '*', changeKind: 'ABSENT_FROM_BATCH', importedAt: batch.uploadedAt, uploaderUserId: batch.uploaderUserId }, update: {} });
          });
        }
      }
    });

    // Everything below works from what is stored, not from what this run applied: an apply that stopped after a row was
    // saved resumes here, so its payout and messages are not lost. A lead whose status now comes from a newer batch
    // (including every stale row, MIS-ORDER) is that batch's to evaluate.
    const appliedRows = await this.prisma.client.misRow.findMany({ where: { batchId, matchState: 'MATCHED', appliedAt: { not: null }, staleReport: false, matchedLeadId: { not: null }, ...(opts.onlyRowIds ? { id: { in: opts.onlyRowIds } } : {}) }, orderBy: { sourceRowNumber: 'asc' }, select: { matchedLeadId: true } });
    const snapshots = new Map((await this.prisma.client.bankStatusSnapshot.findMany({ where: { lastMatchedBatchId: batchId }, select: { leadId: true, firstMatchedAt: true } })).map((x) => [x.leadId, x.firstMatchedAt]));
    const leadIds = [...new Set(appliedRows.map((x) => x.matchedLeadId as string))].filter((l) => snapshots.has(l));

    // F-602: evaluate every applied lead against the bank's payout rules (idempotent by eventKey; corrections → UNDER_REVIEW).
    // One lead that fails does not hold back the others; the apply still ends FAILED, so it is run again.
    let evaluated = 0;
    const failures: unknown[] = [];
    for (const leadId of leadIds) {
      try {
        await this.eligibility.evaluateLead(leadId, batchId);
      } catch (e) {
        failures.push(e);
        this.log.error({ batchId, leadId, err: (e as Error).message }, 'payout evaluation failed');
      }
      await opts.onProgress?.('payouts', ++evaluated, leadIds.length);
    }
    if (failures.length) throw failures[0];

    const changedLeads = new Map<string, string[]>();
    const inScope = new Set(leadIds);
    const changes = await this.prisma.client.bankStatusHistory.findMany({ where: { batchId, OR: [{ changeKind: { in: ['SET', 'CHANGED'] } }, ...(batch.profile.blankOverwrites ? [{ changeKind: 'REPORTED_BLANK' as const, oldValue: { not: null } }] : [])] }, orderBy: { id: 'asc' }, select: { leadId: true, field: true } });
    for (const c of changes) if (inScope.has(c.leadId)) changedLeads.set(c.leadId, [...(changedLeads.get(c.leadId) ?? []), c.field]);
    const isFirstMatch = (leadId: string) => snapshots.get(leadId)?.getTime() === batch.uploadedAt.getTime();
    const toReview = new Set([...changedLeads].filter(([l, f]) => !isFirstMatch(l) && f.some((x) => PAYOUT_TRIGGER_FIELDS.has(x))).map(([l]) => l));
    const reviewEntitlements = toReview.size ? (await this.prisma.client.payoutEntitlement.findMany({ where: { state: { not: 'VOID' }, lead: { statusSnapshot: { lastMatchedBatchId: batchId } } }, select: { id: true, leadId: true } })).filter((e) => toReview.has(e.leadId)).map((e) => e.id) : [];
    updatedChanged += changedLeads.size;
    updatedNoChange += appliedRows.length - changedLeads.size;

    // post-apply: outbox events only when something actually changed (MIS-08)
    if (changedLeads.size) {
      await this.prisma.client.outboxEvent.createMany({ data: [...changedLeads.entries()].map(([leadId, changedFields]) => ({ type: 'mis.lead.changed', payload: { leadId, batchId, changedFields, jobId: `mis.lead.changed:${batchId}:${leadId}` } })) });
      // F-701 / REQ-19 §19.2: cite the fields that changed and their raw values, never the upload (F-826); Advisor, their Manager and Admin only
      for (const [leadId, changedFields] of changedLeads) {
        const lead = await this.prisma.client.lead.findUniqueOrThrow({ where: { id: leadId }, select: { publicRef: true, statusSnapshot: true } });
        const snapValues = (lead.statusSnapshot ?? {}) as unknown as Record<string, string | null>;
        const fields = changedFields.filter((f) => f in MIS_NOTIFY_FIELD_LABEL);
        const changes = (fields.length ? fields : changedFields.filter((f) => (MIS_STATUS_FIELDS as readonly string[]).includes(f))).map((f) => ({ field: f, value: snapValues[f] ?? null }));
        const firstMatch = isFirstMatch(leadId);
        const body = misChangeBody({ kbsRef: lead.publicRef, changes });
        const who = await this.notifications.leadAudience(leadId);
        await this.notifications.notifyMany([who.advisorUserId, who.managerUserId, who.adminUserId], { kind: firstMatch ? 'MIS_MATCHED' : 'MIS_CHANGED', title: 'Bank status updated', body, deepLink: { entityType: 'Lead', entityId: leadId }, sourceRef: { batchId, fields: changes.map((c) => c.field) }, dedupeKey: `mis.lead.changed:${leadId}:${batchId}` });
      }
      if (reviewEntitlements.length) await this.prisma.client.outboxEvent.createMany({ data: reviewEntitlements.map((entitlementId) => ({ type: 'payouts.review', payload: { entitlementId, batchId, jobId: `payouts.review:${batchId}:${entitlementId}` } })) });
    }
    if (!opts.onlyRowIds) {
      const counts = Object.fromEntries((await this.prisma.client.misRow.groupBy({ by: ['matchState'], where: { batchId }, _count: { _all: true } })).map((g) => [g.matchState, g._count._all]));
      // counted from the rows so an apply resumed after a failure still reports every stale row of the batch
      const staleTotal = await this.prisma.client.misRow.count({ where: { batchId, staleReport: true } });
      const totals = { ...((batch.totals as Record<string, unknown>) ?? {}), updatedChanged, updatedNoChange, staleSkipped: staleTotal, unmatched: counts.UNMATCHED ?? 0, conflicts: counts.CONFLICT ?? 0, invalid: counts.INVALID ?? 0, ignored: counts.IGNORED ?? 0, needsReview: (counts.UNMATCHED ?? 0) + (counts.CONFLICT ?? 0), appliedRows: matchedRows.length, callingInterestsApplied: interestRows.length };
      await this.prisma.client.misImportBatch.update({ where: { id: batchId }, data: { stage: 'APPLIED', appliedAt: batch.appliedAt ?? new Date(), totals } });
      await this.notifications.notify({ recipientUserId: actor.userId, kind: 'MIS_IMPORT_RESULT', title: `MIS upload ${batch.publicRef} done`, body: `${updatedChanged} lead(s) updated, ${updatedNoChange} unchanged, ${totals.needsReview + totals.invalid} row(s) with no KBS lead.${staleTotal ? ` ${staleTotal} row(s) were older than the status already on file and were not applied.` : ''}`, deepLink: { entityType: 'MisImportBatch', entityId: batchId }, dedupeKey: `mis:applied:${batchId}:${matchedRows.length}` });
      RequestContextStore.audit({ entityId: batchId, after: { stage: 'APPLIED', totals } });
      return totals;
    }
    return { updatedChanged, updatedNoChange, staleSkipped, appliedRows: matchedRows.length };
  }

  /**
   * A21: one MIS row → a Telecaller's `CallingBankStatus`. Same rules as leads: only inside the MIS apply transaction (INV-01, F-903),
   * blank = unknown and never overwrites (INV-02), stage / decision / activation kept apart (INV-03), no payout evaluation (INV-05).
   * Returns whether a bank value changed; the Telecaller is notified when it did. MIS-ORDER: an older report than the one
   * on file is `stale` — status, freshness markers untouched, no notification.
   */
  private async applyInterestRow(
    batch: { id: string; bankId: string; uploadedAt: Date; publicRef: string },
    row: { id: string; mapped: unknown; mappedDates: unknown; matchedCallingInterestId: string | null },
    blankTokens: string[],
    staleNote: (last: { id: string; publicRef: string; reportDate: Date | null; uploadedAt: Date } | null | undefined) => string | null,
  ): Promise<'changed' | 'same' | 'stale'> {
    const interestId = row.matchedCallingInterestId as string;
    const mapped = (row.mapped as Record<string, string>) ?? {};
    const dates = (row.mappedDates as Record<string, { iso: string | null }>) ?? {};
    const FIELDS = ['applicationNo', 'currentStage', 'finalDecision', 'cardActivationStatus'] as const;
    const changed = await this.prisma.client.$transaction(async (tx) => {
      const claimed = await tx.misRow.updateMany({ where: { id: row.id, appliedAt: null }, data: { appliedAt: new Date() } });
      if (!claimed.count) return [];
      await tx.$executeRawUnsafe(MIS_APPLY_SET_LOCAL);
      const snap = await tx.callingBankStatus.findUnique({ where: { callingInterestId: interestId } });
      const last = snap && snap.lastMatchedBatchId !== batch.id ? await tx.misImportBatch.findUnique({ where: { id: snap.lastMatchedBatchId }, select: { id: true, publicRef: true, reportDate: true, uploadedAt: true } }) : null;
      const note = staleNote(last);
      if (note) {
        await tx.misRow.update({ where: { id: row.id }, data: { staleReport: true, applyNote: note } });
        return null;
      }
      const data: Record<string, string | Date> = {};
      for (const f of FIELDS) {
        const raw = mapped[f];
        if (raw === undefined || isBlankBankValue(raw, blankTokens)) continue;
        if (snap?.[f] !== raw.trim()) data[f] = raw.trim();
      }
      const fdd = dates.finalDecisionDate?.iso;
      if (fdd && snap?.finalDecisionDate?.toISOString() !== fdd) data.finalDecisionDate = new Date(fdd);
      const meta = { lastMatchedAt: batch.uploadedAt, lastMatchedBatchId: batch.id };
      if (snap) await tx.callingBankStatus.update({ where: { id: snap.id }, data: { ...data, ...meta } });
      else await tx.callingBankStatus.create({ data: { callingInterestId: interestId, bankId: batch.bankId, firstMatchedAt: batch.uploadedAt, ...data, ...meta } });
      await tx.callingInterest.update({ where: { id: interestId }, data: { bankReferenceVerified: true } });
      return Object.keys(data).filter((k) => k !== 'finalDecisionDate');
    });
    if (!changed) return 'stale';
    if (changed.length) {
      const i = await this.prisma.client.callingInterest.findUniqueOrThrow({ where: { id: interestId }, select: { telecallerUserId: true, callingRecordId: true, callingRecord: { select: { fullName: true } }, bankStatus: true } });
      const parts = changed.filter((f) => f !== 'applicationNo').map((f) => `${MIS_NOTIFY_FIELD_LABEL[f as keyof typeof MIS_NOTIFY_FIELD_LABEL] ?? f}: ${(i.bankStatus as Record<string, unknown> | null)?.[f] ?? ''}`);
      await this.notifications.notify({ recipientUserId: i.telecallerUserId, kind: 'MIS_CHANGED', title: 'Bank status updated', body: `${i.callingRecord.fullName} — ${parts.join(', ') || 'the bank has the application'}.`, deepLink: { entityType: 'CallingRecord', entityId: i.callingRecordId } /* the record screen shows its Applications */, sourceRef: { batchId: batch.id, fields: changed }, dedupeKey: `mis.interest.changed:${interestId}:${batch.id}` });
    }
    return changed.length > 0 ? 'changed' : 'same';
  }

  /** F-408 §3: change history grouped by batch for one lead. */
  /** REQ-14 §14.6 history grouped by batch; scoped like any other per-lead read (own / team / all). */
  async leadHistory(actor: Actor, leadId: string) {
    const lead = await this.prisma.client.lead.findUnique({ where: { id: leadId }, select: { advisorUserId: true } });
    const ok = !!lead && (actor.role === 'ADMIN' || actor.role === 'ACCOUNTS' || (actor.role === 'MANAGER' && actor.teamUserIds.includes(lead.advisorUserId)) || lead.advisorUserId === actor.userId || (actor.role === 'ADVISOR' && actor.referralUserIds.includes(lead.advisorUserId)) || (await holdsShareOnLead(this.prisma.client, actor, leadId))); // F-824
    if (!ok) throw AppError.notFound('Lead');
    const rows = await this.prisma.client.bankStatusHistory.findMany({ where: { leadId }, orderBy: [{ importedAt: 'desc' }, { field: 'asc' }], include: { batch: { select: { publicRef: true, uploadedAt: true, uploader: { select: { role: true } } } } } });
    const groups = new Map<string, { batchId: string; publicRef: string; importedAt: string; uploaderRole: string; changes: Array<{ field: string; oldValue: string | null; newValue: string | null; changeKind: string; reportedEventDate: string | null }> }>();
    for (const r of rows) {
      const g = groups.get(r.batchId) ?? { batchId: r.batchId, publicRef: r.batch.publicRef, importedAt: r.importedAt.toISOString(), uploaderRole: r.batch.uploader.role, changes: [] };
      g.changes.push({ field: r.field, oldValue: r.oldValue, newValue: r.newValue, changeKind: r.changeKind, reportedEventDate: r.reportedEventDate?.toISOString() ?? null });
      groups.set(r.batchId, g);
    }
    if (seesMisSource(actor)) return [...groups.values()];
    // F-826: others read how the status changed and when, not the upload behind it; repeats and gaps in a file are not changes
    return [...groups.values()]
      .map((g) => ({ ...g, changes: g.changes.filter((c) => c.changeKind === 'SET' || c.changeKind === 'CHANGED') }))
      .filter((g) => g.changes.length)
      .map((g, i, all) => ({ ...g, batchId: String(all.length - i), publicRef: '', uploaderRole: '' }));
  }
}
