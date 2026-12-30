import { type SuppressionReason, toE164India } from '@kbs/shared';
import { Injectable } from '@nestjs/common';

import type { Actor } from '../../common/actor';
import { AppError } from '../../common/errors/app-error';
import { parseTabular } from '../../common/import/tabular';
import { Paginated } from '../../common/interceptors/response-envelope.interceptor';
import { RequestContextStore } from '../../common/request-context';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { FilesService } from '../files/files.service';

type Db = Pick<PrismaService['client'], 'contactSuppression' | 'callingRecord'>;

/**
 * What lifting do-not-contact does to one calling record. Suppressing overwrites the reason a record was hidden, so the
 * record's own state decides: only a customer who was hidden by do-not-contact alone comes back to the calling queue.
 */
function afterLift(c: { hiddenReason: string | null; reviewStatus: string; restrictedAt: Date | null; interactionStatus: string; outcomes: { doNotContact: boolean }[] }) {
  if (!c.hiddenReason?.startsWith('SUPPRESSED:') || c.reviewStatus === 'EXCLUDED' || c.restrictedAt) return {};
  const finished = c.interactionStatus === 'DECLINED' || c.interactionStatus === 'COMPLETED';
  if (!finished) return { hiddenAt: null, hiddenReason: null };
  // the "do not contact" answer itself closed the record: the customer changed their mind, so there is someone to call again
  if (c.outcomes[0]?.doNotContact) return { hiddenAt: null, hiddenReason: null, interactionStatus: 'FOLLOW_UP' as const };
  return { hiddenReason: c.interactionStatus === 'DECLINED' ? 'DECLINED' : 'COMPLETED_NO_FURTHER' }; // closed for its own reason
}

/** F-306: do-not-contact suppression keyed on E.164 mobile (REQ-08 §8.6, REQ-21 §21.2). Never deletes records. */
@Injectable()
export class SuppressionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
  ) {}

  async isSuppressed(mobileE164: string): Promise<boolean> {
    const s = await this.prisma.client.contactSuppression.findUnique({ where: { mobile: mobileE164 }, select: { liftedAt: true } });
    return Boolean(s && !s.liftedAt);
  }

  async suppressedSet(mobiles: string[]): Promise<Set<string>> {
    const rows = await this.prisma.client.contactSuppression.findMany({ where: { mobile: { in: mobiles }, liftedAt: null }, select: { mobile: true } });
    return new Set(rows.map((r) => r.mobile));
  }

  /** Suppress a mobile and hide all its active calling records (kept, never deleted — INV-07). */
  async suppress(actor: Actor | null, mobileE164: string, reason: SuppressionReason, sourceCallingRecordId?: string, db: Db = this.prisma.client) {
    const existing = await db.contactSuppression.findUnique({ where: { mobile: mobileE164 } });
    const row = existing
      ? existing.liftedAt
        ? await db.contactSuppression.update({ where: { mobile: mobileE164 }, data: { reason, sourceCallingRecordId, createdByUserId: actor?.userId, at: new Date(), liftedAt: null, liftedByUserId: null, liftReason: null } })
        : existing
      : await db.contactSuppression.create({ data: { mobile: mobileE164, reason, sourceCallingRecordId, createdByUserId: actor?.userId } });
    await db.callingRecord.updateMany({ where: { mobile: mobileE164, suppressed: false }, data: { suppressed: true, hiddenAt: new Date(), hiddenReason: `SUPPRESSED:${reason}` } });
    return row;
  }

  async list(actor: Actor, page: number, pageSize: number, includeLifted = false) {
    const where = includeLifted ? {} : { liftedAt: null };
    const [rows, total] = await Promise.all([
      this.prisma.client.contactSuppression.findMany({ where, orderBy: { at: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.client.contactSuppression.count({ where }),
    ]);
    return new Paginated(
      rows.map((r) => ({ ...r, mobile: `+91••••••${r.mobile.slice(-4)}`, mobileFull: actor.role === 'ADMIN' ? r.mobile : undefined })),
      page,
      pageSize,
      total,
    );
  }

  async add(actor: Actor, mobile: string, reason: SuppressionReason) {
    const e164 = toE164India(mobile);
    const row = await this.suppress(actor, e164, reason);
    RequestContextStore.audit({ entityId: row.id, after: { mobileLast4: e164.slice(-4), reason } });
    return { id: row.id, mobileLast4: e164.slice(-4), reason: row.reason };
  }

  /** Bulk DND list (CSV/XLSX with a column containing mobiles). */
  async importDnd(actor: Actor, fileId: string) {
    const { file, body } = await this.files.readBytes(fileId);
    if (file.purpose !== 'DND_LIST') throw new AppError('VALIDATION_FAILED', 'Upload the list with purpose DND_LIST first.');
    const parsed = await parseTabular(body, file.contentType);
    const col = parsed.sheet.headers.find((h) => /mobile|phone|msisdn|number/i.test(h)) ?? parsed.sheet.headers[0];
    if (!col) throw new AppError('VALIDATION_FAILED', 'No mobile column found.');
    const valid: string[] = [];
    let invalid = 0;
    for (const r of parsed.sheet.rows) {
      try {
        valid.push(toE164India(r[col] ?? ''));
      } catch {
        invalid++;
      }
    }
    const added = valid.length;
    const mobiles = [...new Set(valid)];
    // F-830: all or nothing, and a database error fails the upload. One number at a time took half an hour for a long list, and
    // a number that failed to save was reported as "invalid" while the customer stayed callable.
    await this.prisma.client.$transaction(async (tx) => {
      const mark = { reason: 'DND_LIST' as const, createdByUserId: actor.userId, at: new Date() };
      for (let i = 0; i < mobiles.length; i += 1000) {
        const part = mobiles.slice(i, i + 1000);
        await tx.contactSuppression.updateMany({ where: { mobile: { in: part }, liftedAt: { not: null } }, data: { ...mark, sourceCallingRecordId: null, liftedAt: null, liftedByUserId: null, liftReason: null } });
        await tx.contactSuppression.createMany({ data: part.map((mobile) => ({ mobile, ...mark })), skipDuplicates: true });
        await tx.callingRecord.updateMany({ where: { mobile: { in: part }, suppressed: false }, data: { suppressed: true, hiddenAt: new Date(), hiddenReason: 'SUPPRESSED:DND_LIST' } });
      }
    }, { timeout: Math.max(30_000, mobiles.length * 5), maxWait: 10_000 });
    RequestContextStore.audit({ entityId: fileId, metadata: { added, invalid, column: col } });
    return { added, invalid, column: col };
  }

  async lift(actor: Actor, id: string, reason: string) {
    const s = await this.prisma.client.contactSuppression.findUnique({ where: { id } });
    if (!s) throw AppError.notFound('Suppression');
    if (s.liftedAt) return { id, liftedAt: s.liftedAt };
    const { liftedAt, backInQueue } = await this.prisma.client.$transaction(async (tx) => {
      const r = await tx.contactSuppression.update({ where: { id }, data: { liftedAt: new Date(), liftedByUserId: actor.userId, liftReason: reason } });
      const records = await tx.callingRecord.findMany({
        where: { mobile: s.mobile, suppressed: true },
        select: { id: true, hiddenReason: true, reviewStatus: true, restrictedAt: true, interactionStatus: true, outcomes: { orderBy: { at: 'desc' }, take: 1, select: { doNotContact: true } } },
      });
      let backInQueue = 0;
      for (const c of records) {
        const back = afterLift(c);
        if (back.hiddenAt === null) backInQueue++;
        await tx.callingRecord.update({ where: { id: c.id }, data: { suppressed: false, ...back } });
      }
      return { liftedAt: r.liftedAt, backInQueue };
    });
    RequestContextStore.audit({ entityId: id, before: { liftedAt: null }, after: { liftedAt, backInQueue }, reason });
    return { id, liftedAt, backInQueue };
  }
}
