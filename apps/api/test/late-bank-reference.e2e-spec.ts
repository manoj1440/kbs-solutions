import { makePublicRef, RefPrefix } from '@kbs/shared';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

import type { PrismaService } from '../src/infra/prisma/prisma.service';
import { PayoutEligibilityService } from '../src/modules/payouts/eligibility.service';

import { ADMIN_MOBILE, auth, bootTestApp, idem, loginAs, resetDatabase } from './helpers';
import { hdfcWorkbook, type MisRowInput, XLSX_TYPE } from './mis-fixture';

/** F-830: bank references typed late, wrongly or twice must not lose a payout, block its owner or pay one card twice. */
describe('F-830 bank references and payouts', () => {
  let app: INestApplication;
  let prisma: PrismaService['client'];
  let admin: string;
  let advisor: string;
  let advisorId: string;
  let bankId: string;
  let cardId: string;
  let n = 0;
  const api = () => request(app.getHttpServer());
  const ACTIVE = { CURRENT_STAGE: 'Decisioned Cases', FINAL_DECISION: 'Approve', 'Card Activation Staus': 'V + ACTIVE' };
  const day = (offset: number) => new Date(Date.now() + 330 * 60_000 + offset * 86_400_000).toISOString().slice(0, 10);

  const lead = async () => (await prisma.lead.create({ data: { publicRef: makePublicRef(RefPrefix.LEAD), advisorUserId: advisorId, reportingParentUserIdSnapshot: advisorId, bankId, cardId, customerFullName: `Late ${++n}`, customerMobile: `+9195557${String(10_000 + n)}`, pincode: '302001', employmentType: 'SALARIED', annualIncomeItr: 500000, declarations: {}, bureauAckAt: new Date(), idempotencyKey: idem() } })).id;
  const setRef = (id: string, value: string, token = advisor) => api().post(`/api/v1/leads/${id}/bank-reference`).set(auth(token)).set('idempotency-key', idem()).send({ referenceKind: 'APPLICATION_NO', referenceValue: value });
  async function create(rows: MisRowInput[], reportDate?: string) {
    const up = await api().post('/api/v1/files/mis').set(auth(admin)).attach('file', await hdfcWorkbook(rows), { filename: `late-${idem()}.xlsx`, contentType: XLSX_TYPE }).expect(201);
    return { fileId: up.body.data.id as string, ...(await api().post('/api/v1/mis/batches').set(auth(admin)).set('idempotency-key', idem()).send({ bankId, fileId: up.body.data.id, ...(reportDate ? { reportDate } : {}) }).expect(201)).body.data } as { id: string; fileId: string };
  }
  const applyBatch = (id: string) => api().post(`/api/v1/mis/batches/${id}/apply`).set(auth(admin)).set('idempotency-key', idem());
  async function apply(rows: MisRowInput[], reportDate?: string) {
    const { id } = await create(rows, reportDate);
    await applyBatch(id).expect(201);
    return id;
  }
  const payouts = (leadId: string) => prisma.payoutEntitlement.findMany({ where: { leadId } });

  beforeAll(async () => {
    await resetDatabase(process.env.DATABASE_URL as string);
    ({ app, prisma } = await bootTestApp());
    admin = (await loginAs(app, prisma, ADMIN_MOBILE)).accessToken;
    bankId = (await prisma.bank.findUniqueOrThrow({ where: { code: 'HDFC' } })).id;
    const profileId = (await prisma.misImportProfile.findFirstOrThrow({ where: { bankId } })).id;
    await api().post(`/api/v1/mis/profiles/${profileId}/approve`).set(auth(admin)).set('idempotency-key', idem()).send({ reason: 'test' }).expect(201);
    advisorId = (await prisma.user.create({ data: { publicRef: makePublicRef(RefPrefix.USER), mobile: '+919555998301', role: 'ADVISOR', status: 'ACTIVE', fullName: 'Adv Late', advisorProfile: { create: { onboardingStep: 'COMPLETE' } } } })).id;
    advisor = (await loginAs(app, prisma, '9555998301')).accessToken;
    cardId = (await prisma.creditCard.create({ data: { bankId, name: 'HDFC Late', status: 'PUBLISHED' } })).id;
  });
  afterAll(async () => app.close());

  it('a reference typed after its sheet was applied is matched by the next sheet, and the payout is created; saving it alone reveals nothing', async () => {
    const id = await lead();
    const old = await apply([{ 'Application No': 'LATE-1', ...ACTIVE }], day(-3));
    await setRef(id, 'LATE-1').expect(201);
    expect(await prisma.bankStatusSnapshot.count({ where: { leadId: id } })).toBe(0); // no way to test-guess bank numbers
    await apply([{ 'Application No': 'OTHER-1', CURRENT_STAGE: 'Login' }]);
    expect(await prisma.bankStatusSnapshot.findUniqueOrThrow({ where: { leadId: id } })).toMatchObject({ cardActivationStatus: 'V + ACTIVE', lastMatchedBatchId: old });
    expect(await payouts(id)).toHaveLength(1);
    await apply([{ 'Application No': 'OTHER-2', CURRENT_STAGE: 'Login' }]);
    expect(await payouts(id)).toHaveLength(1);
  });

  it('several late sheets are applied oldest report first, whatever order they were uploaded in', async () => {
    const id = await lead();
    await apply([{ 'Application No': 'LATE-2', CURRENT_STAGE: 'Card dispatched', FINAL_DECISION: 'Approve' }], day(-1));
    await apply([{ 'Application No': 'LATE-2', CURRENT_STAGE: 'Login' }], day(-5));
    await setRef(id, 'LATE-2').expect(201);
    await apply([{ 'Application No': 'OTHER-3', CURRENT_STAGE: 'Login' }]);
    expect((await prisma.bankStatusSnapshot.findUniqueOrThrow({ where: { leadId: id } })).currentStage).toBe('Card dispatched');
    expect(await prisma.misRow.count({ where: { matchedLeadId: id, staleReport: true } })).toBe(0);
  });

  it('a number typed on the wrong lead and corrected there is free for its real owner', async () => {
    const [wrong, right] = [await lead(), await lead()];
    await setRef(wrong, 'TYPO-1').expect(201);
    await setRef(right, 'TYPO-1').expect(409);
    await setRef(wrong, 'TYPO-2').expect(201);
    await setRef(right, 'TYPO-1').expect(201);
    expect(await prisma.bankApplicationLinkage.findFirstOrThrow({ where: { referenceValue: 'TYPO-1' } })).toMatchObject({ leadId: right, supersededAt: null });
  });

  it('two leads claiming a free number at once: one gets it, the other a clear 409', async () => {
    const ids = [await lead(), await lead()];
    const got = await Promise.all(ids.map((id) => setRef(id, 'RACE-1')));
    expect(got.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('a reference the bank confirmed cannot leave a lead that has its payout: one bank card is paid once', async () => {
    const [first, second] = [await lead(), await lead()];
    await setRef(first, 'PAID-1').expect(201);
    const batchId = await apply([{ 'Application No': 'PAID-1', ...ACTIVE }]);
    expect(await payouts(first)).toHaveLength(1);
    expect((await setRef(first, 'PAID-2', admin).expect(409)).body.error.message).toContain('payout already exists');
    // an older record where it was replaced before this rule: still not free for others
    await prisma.bankApplicationLinkage.updateMany({ where: { leadId: first }, data: { supersededAt: new Date() } });
    await setRef(second, 'PAID-1').expect(409);
    const row = await prisma.misRow.findFirstOrThrow({ where: { batchId } });
    await api().post(`/api/v1/mis/rows/${row.id}/resolve`).set(auth(admin)).set('idempotency-key', idem()).send({ action: 'LINK_TO_LEAD', leadId: second, referenceKind: 'APPLICATION_NO', reason: 'moved by hand' }).expect(409);
    expect(await payouts(second)).toHaveLength(0);
  });

  it('after payment every new bank reversal raises an exception, a repeated one does not', async () => {
    const id = await lead();
    await setRef(id, 'REV-1').expect(201);
    await apply([{ 'Application No': 'REV-1', ...ACTIVE }]);
    const [e] = await payouts(id);
    await prisma.payoutEntitlement.update({ where: { id: e.id }, data: { state: 'PAID' } });
    const raised = () => prisma.payoutEntitlementEvent.count({ where: { entitlementId: e.id, reason: { startsWith: 'Correction after payment' } } });
    const report = (activation: string, mark: string) => apply([{ 'Application No': 'REV-1', CURRENT_STAGE: mark, FINAL_DECISION: 'Approve', 'Card Activation Staus': activation }]);
    await report('INACTIVE', 'a');
    expect(await raised()).toBe(1);
    await report('INACTIVE', 'b');
    expect(await raised()).toBe(1);
    await report('V + ACTIVE', 'c');
    await report('V + ACTIVE', 'd');
    expect(await raised()).toBe(1);
    await report('INACTIVE', 'e');
    expect(await raised()).toBe(2);
    expect((await payouts(id))[0].state).toBe('PAID');
  });

  it('uploading the same file after a part-applied failure returns that batch, which can be finished', async () => {
    const [a, b] = [await lead(), await lead()];
    await setRef(a, 'PART-1').expect(201);
    await setRef(b, 'PART-2').expect(201);
    const batch = await create([{ 'Application No': 'PART-1', ...ACTIVE }, { 'Application No': 'PART-2', ...ACTIVE }]);
    const spy = jest.spyOn(app.get(PayoutEligibilityService), 'evaluateLead').mockRejectedValueOnce(new Error('transaction timed out'));
    expect((await applyBatch(batch.id)).status).toBe(500);
    spy.mockRestore();
    const again = await api().post('/api/v1/mis/batches').set(auth(admin)).set('idempotency-key', idem()).send({ bankId, fileId: batch.fileId }).expect(201);
    expect(again.body.data).toMatchObject({ id: batch.id, stage: 'FAILED' });
    await applyBatch(batch.id).expect(201);
    expect([(await payouts(a)).length, (await payouts(b)).length]).toEqual([1, 1]);
  });
});
