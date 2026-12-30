import { makePublicRef, RefPrefix } from '@kbs/shared';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

import type { PrismaService } from '../src/infra/prisma/prisma.service';
import { MisPipelineService } from '../src/modules/mis/mis-pipeline.service';
import { NotificationsService } from '../src/modules/notifications/notifications.service';

import { ADMIN_MOBILE, auth, bootTestApp, idem, loginAs, resetDatabase } from './helpers';
import { hdfcWorkbook, type MisRowInput, XLSX_TYPE } from './mis-fixture';

/** F-831: the Admin takes a wrongly matched bank application off a lead, and may give it to the right one. */
describe('F-831 correcting a wrong bank match', () => {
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

  const lead = async () => (await prisma.lead.create({ data: { publicRef: makePublicRef(RefPrefix.LEAD), advisorUserId: advisorId, reportingParentUserIdSnapshot: advisorId, bankId, cardId, customerFullName: `Match ${++n}`, customerMobile: `+9195558${String(10_000 + n)}`, pincode: '302001', employmentType: 'SALARIED', annualIncomeItr: 500000, declarations: {}, bureauAckAt: new Date(), idempotencyKey: idem() } })).id;
  const setRef = (id: string, value: string, token = advisor) => api().post(`/api/v1/leads/${id}/bank-reference`).set(auth(token)).set('idempotency-key', idem()).send({ referenceKind: 'APPLICATION_NO', referenceValue: value });
  async function create(rows: MisRowInput[], reportDate?: string) {
    const up = await api().post('/api/v1/files/mis').set(auth(admin)).attach('file', await hdfcWorkbook(rows), { filename: `match-${idem()}.xlsx`, contentType: XLSX_TYPE }).expect(201);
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
    advisorId = (await prisma.user.create({ data: { publicRef: makePublicRef(RefPrefix.USER), mobile: '+919555998311', role: 'ADVISOR', status: 'ACTIVE', fullName: 'Adv Match', advisorProfile: { create: { onboardingStep: 'COMPLETE' } } } })).id;
    const manager = await prisma.user.create({ data: { publicRef: makePublicRef(RefPrefix.USER), mobile: '+919555998312', role: 'MANAGER', status: 'ACTIVE', fullName: 'Mgr Match' } });
    await prisma.reportingAssignment.create({ data: { childUserId: advisorId, parentUserId: manager.id, source: 'AGENT_CODE', status: 'ACTIVE' } });
    advisor = (await loginAs(app, prisma, '9555998311')).accessToken;
    cardId = (await prisma.creditCard.create({ data: { bankId, name: 'HDFC Match', status: 'PUBLISHED' } })).id;
  });
  afterAll(async () => app.close());

  const fix = (id: string, body: object = {}, token = admin) => api().post(`/api/v1/leads/${id}/bank-match-correction`).set(auth(token)).set('idempotency-key', idem()).send({ reason: 'bank sheet shows another customer', ...body });
  const look = (id: string, toLead?: string, token = admin) => api().get(`/api/v1/leads/${id}/bank-match-correction`).query(toLead ? { toLead } : {}).set(auth(token));
  const refOf = async (id: string) => (await prisma.lead.findUniqueOrThrow({ where: { id } })).publicRef;
  const snapshot = (leadId: string) => prisma.bankStatusSnapshot.findUnique({ where: { leadId } });
  const states = async (leadId: string) => (await payouts(leadId)).map((p) => p.state).sort();
  /** A lead the bank confirmed under `value`, with one unpaid payout. */
  async function matched(value: string, more: MisRowInput[] = []) {
    const id = await lead();
    await setRef(id, value).expect(201);
    const batchId = await apply([{ 'Application No': value, ...ACTIVE }, ...more]);
    expect(await states(id)).toEqual(['ELIGIBLE_AVAILABLE']);
    return { id, batchId };
  }

  it('moves the match to the right lead: the wrong one is empty and its payout void, the right one has status and one payout', async () => {
    const { id: wrong, batchId } = await matched('MOVE-1');
    const right = await lead();
    const seen = (await look(wrong, await refOf(right)).expect(200)).body.data;
    expect(seen).toMatchObject({ blocked: null, targetProblem: null, applications: [[{ value: 'MOVE-1' }]], target: { id: right }, payouts: [{ state: 'ELIGIBLE_AVAILABLE' }] });
    expect((await fix(wrong, { toLead: await refOf(right) }).expect(201)).body.data).toMatchObject({ movedTo: await refOf(right), payoutsVoided: 1, waitingForNextUpload: false });
    expect(await snapshot(wrong)).toBeNull();
    expect(await prisma.bankStatusHistory.count({ where: { leadId: wrong } })).toBe(0);
    expect(await states(wrong)).toEqual(['VOID']);
    expect(await snapshot(right)).toMatchObject({ cardActivationStatus: 'V + ACTIVE', lastMatchedBatchId: batchId });
    expect(await states(right)).toEqual(['ELIGIBLE_AVAILABLE']);
    expect(await prisma.bankApplicationLinkage.findFirstOrThrow({ where: { referenceValue: 'MOVE-1' } })).toMatchObject({ leadId: right, supersededAt: null, verificationStatus: 'VERIFIED_BY_MIS_MATCH' });
    // the next sheet follows the new owner
    await apply([{ 'Application No': 'MOVE-1', ...ACTIVE, CURRENT_STAGE: 'Card dispatched' }]);
    expect((await snapshot(right))?.currentStage).toBe('Card dispatched');
    expect(await snapshot(wrong)).toBeNull();
    expect(await states(right)).toEqual(['ELIGIBLE_AVAILABLE']);
    // what was removed stays on record, without the other customer's raw row
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'lead.bankMatchCorrected', entityId: wrong } });
    expect(JSON.stringify(log.before)).toContain('MOVE-1');
    expect(JSON.stringify(log.before)).toContain('V + ACTIVE');
    expect(JSON.stringify(log.before)).not.toContain('rawLatest');
    expect(log.reason).toBe('bank sheet shows another customer');
    expect(await prisma.auditLog.count({ where: { action: 'lead.bankMatchCorrected', entityId: wrong } })).toBe(1);
  });

  it('the corrected lead then gets its own status and a new payout, also from the same sheet', async () => {
    const { id, batchId } = await matched('SAME-1', [{ 'Application No': 'SAME-2', ...ACTIVE, CURRENT_STAGE: 'Card dispatched' }]);
    await fix(id).expect(201);
    await setRef(id, 'SAME-1').expect(409); // the Advisor cannot type the removed number back
    await setRef(id, 'SAME-2').expect(201);
    await apply([{ 'Application No': 'OTHER-S', CURRENT_STAGE: 'Login' }]);
    expect(await snapshot(id)).toMatchObject({ currentStage: 'Card dispatched', lastMatchedBatchId: batchId });
    expect(await prisma.bankStatusHistory.findFirstOrThrow({ where: { leadId: id, batchId, field: 'currentStage' } })).toMatchObject({ changeKind: 'SET', newValue: 'Card dispatched' });
    expect(await states(id)).toEqual(['ELIGIBLE_AVAILABLE', 'VOID']);
  });

  it('removed without a new owner, the number is free and its real lead gets the status with the next sheet', async () => {
    const { id: wrong } = await matched('FREE-1');
    expect((await fix(wrong).expect(201)).body.data.movedTo).toBeNull();
    const right = await lead();
    await setRef(right, 'FREE-1').expect(201);
    await apply([{ 'Application No': 'OTHER-F', CURRENT_STAGE: 'Login' }]);
    expect((await snapshot(right))?.cardActivationStatus).toBe('V + ACTIVE');
    expect(await states(right)).toEqual(['ELIGIBLE_AVAILABLE']);
    expect(await snapshot(wrong)).toBeNull();
  });

  it('both reference numbers of one bank application move together', async () => {
    const wrong = await lead();
    await setRef(wrong, 'BOTH-1').expect(201);
    await prisma.bankApplicationLinkage.create({ data: { leadId: wrong, bankId, referenceKind: 'APPLICATION_REFERENCE_NUMBER', referenceValue: 'BOTH-ARN', source: 'ADMIN_ENTERED', enteredByUserId: advisorId } });
    await apply([{ 'Application No': 'BOTH-1', APPLICATION_REFERENCE_NUMBER: 'BOTH-ARN', ...ACTIVE }]);
    const right = await lead();
    await fix(wrong, { toLead: await refOf(right) }).expect(201);
    expect(await prisma.bankApplicationLinkage.count({ where: { leadId: right, supersededAt: null } })).toBe(2);
    expect(await prisma.bankApplicationLinkage.count({ where: { leadId: wrong } })).toBe(0);
    expect(await states(right)).toEqual(['ELIGIBLE_AVAILABLE']);
  });

  it('a lead that carries its own application and a wrong one loses only the wrong one', async () => {
    const id = await lead();
    await setRef(id, 'OWN-1').expect(201);
    await prisma.bankApplicationLinkage.create({ data: { leadId: id, bankId, referenceKind: 'APPLICATION_REFERENCE_NUMBER', referenceValue: 'WRONG-2', source: 'ADMIN_ENTERED', enteredByUserId: advisorId } });
    await apply([{ 'Application No': 'OWN-1', ...ACTIVE, CURRENT_STAGE: 'Card dispatched' }]);
    await apply([{ APPLICATION_REFERENCE_NUMBER: 'WRONG-2', ...ACTIVE, CURRENT_STAGE: 'Login' }]);
    expect((await snapshot(id))?.currentStage).toBe('Login');
    const right = await lead();
    expect((await look(id).expect(200)).body.data.applications).toHaveLength(2);
    await fix(id, { toLead: await refOf(right) }).expect(409); // it has to be said which one is wrong
    await fix(id, { toLead: await refOf(right), reference: 'NOT-HERE' }).expect(409);
    await fix(id, { toLead: await refOf(right), reference: 'WRONG-2' }).expect(201);
    expect((await snapshot(id))?.currentStage).toBe('Card dispatched');
    expect(await prisma.bankApplicationLinkage.findMany({ where: { leadId: id } })).toMatchObject([{ referenceValue: 'OWN-1', verificationStatus: 'VERIFIED_BY_MIS_MATCH', supersededAt: null }]);
    expect(await states(id)).toEqual(['ELIGIBLE_AVAILABLE', 'VOID']);
    expect((await snapshot(right))?.currentStage).toBe('Login');
    expect(await states(right)).toEqual(['ELIGIBLE_AVAILABLE']);
  });

  it('a corrected and re-earned lead counts once for its Advisor, and the cancelled payout is not shown as an earning', async () => {
    const total = async () => (await api().get('/api/v1/payouts/me/ledger').set(auth(advisor)).expect(200)).body.data.totals.eligible.count as number;
    const before = await total();
    const { id } = await matched('ONCE-1');
    await fix(id).expect(201);
    expect(await total()).toBe(before);
    expect((await api().get(`/api/v1/leads/${id}`).set(auth(advisor)).expect(200)).body.data.payouts).toEqual([]);
    await setRef(id, 'ONCE-2').expect(201);
    await apply([{ 'Application No': 'ONCE-2', ...ACTIVE }]);
    expect(await total()).toBe(before + 1);
    expect((await api().get(`/api/v1/leads/${id}`).set(auth(advisor)).expect(200)).body.data.payouts).toHaveLength(1);
  });

  it('a message that cannot be sent does not turn a saved correction into an error', async () => {
    const { id } = await matched('MSG-1');
    const spy = jest.spyOn(app.get(NotificationsService), 'leadAudience').mockRejectedValueOnce(new Error('down'));
    await fix(id).expect(201);
    spy.mockRestore();
    expect(await prisma.auditLog.count({ where: { action: 'lead.bankMatchCorrected', entityId: id } })).toBe(1);
  });

  it('is refused while a payout is in an open request or already paid, and says so before', async () => {
    const { id } = await matched('LOCK-1');
    const [card] = await payouts(id);
    await api().post('/api/v1/payouts/requests').set(auth(advisor)).set('idempotency-key', idem()).send({ entitlementIds: [card.id] }).expect(201);
    expect((await look(id).expect(200)).body.data.blocked).toContain('payout request');
    expect((await fix(id).expect(409)).body.error.message).toContain('payout request');
    // under review it is still an item of that request
    await prisma.payoutEntitlement.update({ where: { id: card.id }, data: { state: 'UNDER_REVIEW' } });
    await fix(id).expect(409);
    await prisma.payoutEntitlement.update({ where: { id: card.id }, data: { state: 'PAID' } });
    expect((await look(id).expect(200)).body.data.blocked).toContain('already paid');
    await fix(id).expect(409);
    expect(await snapshot(id)).not.toBeNull();
    expect(await states(id)).toEqual(['PAID']);
  });

  it('is refused for everyone but the Admin, without a confirmed match, for a wrong target and while a sheet is running', async () => {
    const { id } = await matched('DENY-1');
    await fix(id, {}, advisor).expect(403);
    await look(id, undefined, advisor).expect(403);
    await fix(id, { reason: 'x' }).expect(400);
    await fix(await lead()).expect(409);
    await fix(id, { toLead: 'KBS-L-NOTHERE1' }).expect(409);
    await fix(id, { toLead: await refOf(id) }).expect(409);
    const { id: taken, batchId } = await matched('DENY-2');
    expect((await look(id, await refOf(taken)).expect(200)).body.data).toMatchObject({ blocked: null, target: null });
    await fix(id, { toLead: await refOf(taken) }).expect(409);
    const bank = await prisma.bank.create({ data: { code: 'OTHB', displayName: 'Other' } });
    const other = await lead();
    await prisma.lead.update({ where: { id: other }, data: { bankId: bank.id } });
    await fix(id, { toLead: await refOf(other) }).expect(409);
    await prisma.misImportBatch.update({ where: { id: batchId }, data: { stage: 'APPLYING' } });
    expect((await fix(id).expect(409)).body.error.message).toContain('bank sheet');
    await prisma.misImportBatch.update({ where: { id: batchId }, data: { stage: 'APPLIED' } });
    expect(await states(id)).toEqual(['ELIGIBLE_AVAILABLE']);
  });

  it('two corrections at once: one works, the other finds nothing to correct', async () => {
    const { id } = await matched('TWICE-1');
    const targets = [await lead(), await lead()];
    const got = await Promise.all(targets.map(async (t) => fix(id, { toLead: await refOf(t) })));
    expect(got.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await Promise.all(targets.map(states))).flat()).toEqual(['ELIGIBLE_AVAILABLE']);
  });

  it('when applying to the right lead stops part-way, the correction stands and the next sheet finishes it', async () => {
    const { id: wrong } = await matched('STOP-1');
    const right = await lead();
    const spy = jest.spyOn(app.get(MisPipelineService), 'applyWaitingRows').mockRejectedValueOnce(new Error('connection lost'));
    expect((await fix(wrong, { toLead: await refOf(right) }).expect(201)).body.data.waitingForNextUpload).toBe(true);
    spy.mockRestore();
    expect(await states(wrong)).toEqual(['VOID']);
    expect(await snapshot(right)).toBeNull();
    await apply([{ 'Application No': 'OTHER-P', CURRENT_STAGE: 'Login' }]);
    expect(await states(right)).toEqual(['ELIGIBLE_AVAILABLE']);
  });

  it('a sheet matched before the correction does not bring the wrong status back', async () => {
    const { id: wrong } = await matched('OLD-1');
    const { id: waiting } = await create([{ 'Application No': 'OLD-1', ...ACTIVE, CURRENT_STAGE: 'Card dispatched' }]);
    const pipeline = app.get(MisPipelineService);
    await pipeline.match(waiting);
    const row = await prisma.misRow.findFirstOrThrow({ where: { batchId: waiting } });
    await fix(wrong).expect(201);
    // the running upload still believes the old match
    await prisma.misRow.update({ where: { id: row.id }, data: { matchState: 'MATCHED', matchedLeadId: wrong } });
    await pipeline.apply({ userId: advisorId } as never, waiting, { onlyRowIds: [row.id] });
    expect(await snapshot(wrong)).toBeNull();
    expect(await prisma.misRow.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ matchState: 'UNMATCHED', matchedLeadId: null, appliedAt: null });
  });

  it('a payout requested at the same moment: either the request or the correction wins, never both', async () => {
    for (let i = 0; i < 5; i++) {
      const { id } = await matched(`RACE-${i}`);
      const [card] = await payouts(id);
      const [asked, fixed] = await Promise.all([api().post('/api/v1/payouts/requests').set(auth(advisor)).set('idempotency-key', idem()).send({ entitlementIds: [card.id] }), fix(id)]);
      expect([asked.status === 201, fixed.status === 201].filter(Boolean)).toHaveLength(1);
      expect(await states(id)).toEqual([asked.status === 201 ? 'RESERVED' : 'VOID']);
      expect((await snapshot(id)) === null).toBe(fixed.status === 201);
    }
  });

  it('a team share on the wrong lead is cancelled too, its holder is told, and it can be earned again', async () => {
    const holder = await prisma.user.create({ data: { publicRef: makePublicRef(RefPrefix.USER), mobile: '+919555998313', role: 'ADVISOR', status: 'ACTIVE', fullName: 'Share Holder', advisorProfile: { create: { onboardingStep: 'COMPLETE' } } } });
    const id = await lead();
    await prisma.lead.update({ where: { id }, data: { reportingParentUserIdSnapshot: holder.id } });
    await setRef(id, 'TEAM-1').expect(201);
    await apply([{ 'Application No': 'TEAM-1', ...ACTIVE }]);
    expect(await states(id)).toEqual(['ELIGIBLE_AVAILABLE', 'ELIGIBLE_AVAILABLE']);
    expect((await fix(id).expect(201)).body.data.payoutsVoided).toBe(2);
    expect(await states(id)).toEqual(['VOID', 'VOID']);
    expect(await prisma.notification.count({ where: { recipientUserId: holder.id, title: 'Bank status corrected' } })).toBe(1);
    await setRef(id, 'TEAM-2').expect(201);
    await apply([{ 'Application No': 'TEAM-2', ...ACTIVE }]);
    expect((await payouts(id)).filter((p) => p.state === 'ELIGIBLE_AVAILABLE').map((p) => p.kind).sort()).toEqual(['OWN', 'REFERRAL']);
  });

  it('tells the Advisor in plain words, without the other lead, the sheet or the reason', async () => {
    const { id: wrong } = await matched('TELL-1');
    const right = await lead();
    await fix(wrong, { toLead: await refOf(right) }).expect(201);
    const note = await prisma.notification.findFirstOrThrow({ where: { recipientUserId: advisorId, title: 'Bank status corrected' }, orderBy: { createdAt: 'desc' } });
    const [card] = await prisma.payoutEntitlement.findMany({ where: { leadId: wrong }, include: { events: true } });
    const text = [note.title, note.body, card.reviewReason, ...card.events.map((e) => e.reason)].join(' ');
    expect(text).toContain(await refOf(wrong));
    for (const secret of [await refOf(right), 'TELL-1', 'MIS', 'KBS-M-', 'another customer']) expect(text).not.toContain(secret);
  });
});
