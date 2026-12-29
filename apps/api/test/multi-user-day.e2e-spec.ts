import { makePublicRef, RefPrefix } from '@kbs/shared';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { CryptoService } from '../src/common/crypto/crypto.service';
import type { PrismaService } from '../src/infra/prisma/prisma.service';

import { ADMIN_MOBILE, auth, bootTestApp, idem, loginAs, resetDatabase } from './helpers';
import { hdfcWorkbook, XLSX_TYPE } from './mis-fixture';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]);
const TELECALLERS = 12;
const ADVISORS = 12;
const LEADS_EACH = 3;
const CUSTOMERS = 60;
const PRICE = 1500.55;
const pad = (n: number, len = 3) => String(n).padStart(len, '0');
const statuses = (rs: Array<{ status: number }>) => rs.map((r) => r.status).sort();

/** One working day with everyone active at once, including double taps and second tabs. The steps run in order. */
describe('multi-user working day: calling, leads, bank file, payouts', () => {
  let app: INestApplication;
  let prisma: PrismaService['client'];
  let admin: string;
  let accounts: string;
  let bankId: string;
  let cardId: string;
  const managers: Array<{ id: string; token: string }> = [];
  const telecallers: Array<{ id: string; token: string }> = [];
  const advisors: Array<{ id: string; token: string; manager: number }> = [];
  const leads: Array<{ id: string; advisor: number; appNo: string }> = [];
  const payouts: Array<{ id: string; advisor: number }> = [];
  const api = () => request(app.getHttpServer());
  const post = (path: string, token: string, body: object = {}, key = idem()) => api().post(`/api/v1${path}`).set(auth(token)).set('idempotency-key', key).send(body);
  const patch = (path: string, token: string, body: object) => api().patch(`/api/v1${path}`).set(auth(token)).send(body).expect(200);

  beforeAll(async () => {
    await resetDatabase(process.env.DATABASE_URL as string);
    ({ app, prisma } = await bootTestApp());
    admin = (await loginAs(app, prisma, ADMIN_MOBILE)).accessToken;
    const config: Record<string, unknown> = {
      'network.enforceForTelecallers': false,
      'mis.asyncRowThreshold': 2000, // apply inside the request, so that two applies really race (as a job only one would run)
      'compliance.callingListConsentConfirmedByCompliance': true,
      'leads.declarations': [{ id: 'D1', version: '1', text: 'I confirm the details are accurate.' }],
    };
    for (const [key, value] of Object.entries(config)) await api().put(`/api/v1/config/${key}`).set(auth(admin)).send({ value, reason: 'test' }).expect(200);
    await prisma.pincodeMaster.createMany({ data: [{ pincode: '302001', officeName: 'Jaipur GPO', district: 'Jaipur', state: 'Rajasthan' }], skipDuplicates: true });
    bankId = (await prisma.bank.findUniqueOrThrow({ where: { code: 'HDFC' } })).id;
    cardId = (await post('/catalogue/cards', admin, { bankId, name: 'HDFC Day', availability: 'ALL_INDIA', applyUrl: 'https://apply.hdfcbank.com/day', active: true }).expect(201)).body.data.id;

    await post('/users', admin, { role: 'ACCOUNTS', fullName: 'Accounts Day', mobile: '9666600077' }).expect(201);
    accounts = (await loginAs(app, prisma, '9666600077')).accessToken;
    for (let i = 0; i < 2; i++) {
      const mobile = `98111000${pad(i, 2)}`;
      const id = (await post('/users', admin, { role: 'MANAGER', fullName: `Manager ${i}`, mobile }).expect(201)).body.data.id as string;
      await prisma.advisorProfile.create({ data: { userId: id, onboardingStep: 'COMPLETE', reviewOutcome: 'APPROVED' } }); // F-825: a payee too
      managers.push({ id, token: (await loginAs(app, prisma, mobile)).accessToken });
    }
    for (let i = 0; i < TELECALLERS; i++) {
      const mobile = `97111000${pad(i, 2)}`;
      const id = (await post('/telecallers', managers[i % 2]!.token, { fullName: `Telecaller ${i}`, mobile }).expect(201)).body.data.id as string;
      await prisma.trainingEnrollment.update({ where: { telecallerUserId: id }, data: { status: 'PASSED', passedAt: new Date(), firstLoginAt: new Date() } });
      telecallers.push({ id, token: (await loginAs(app, prisma, mobile)).accessToken });
    }
    const crypto = app.get(CryptoService);
    for (let i = 0; i < ADVISORS; i++) {
      const mobile = `95111000${pad(i, 2)}`;
      const u = await prisma.user.create({ data: { publicRef: makePublicRef(RefPrefix.USER), mobile: `+91${mobile}`, role: 'ADVISOR', status: 'ACTIVE', fullName: `Advisor ${i}` } });
      await prisma.reportingAssignment.create({ data: { childUserId: u.id, parentUserId: managers[i % 2]!.id, source: 'AGENT_CODE', status: 'ACTIVE' } });
      await prisma.advisorProfile.create({ data: { userId: u.id, onboardingStep: 'COMPLETE', identityStatus: 'VERIFIED', reviewOutcome: 'APPROVED', bankAccountEncrypted: crypto.encrypt(`1234567890${pad(i, 2)}`), bankAccountLast4: `90${pad(i, 2)}`, ifsc: 'HDFC0001234', bankName: 'HDFC Bank', accountHolderName: `Advisor ${i}` } });
      advisors.push({ id: u.id, token: (await loginAs(app, prisma, mobile)).accessToken, manager: i % 2 });
    }
  }, 120_000);
  afterAll(async () => app.close());

  it('allocating twice at once gives every customer to exactly one Telecaller, evenly', async () => {
    const uploaderUserId = (await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' } })).id;
    const file = await prisma.storedFile.create({ data: { purpose: 'CUSTOMER_LIST', bucket: 'test', key: 'test/day.csv', originalName: 'day.csv', contentType: 'text/csv', sizeBytes: 10, sha256: 'd'.repeat(64), uploadedByUserId: uploaderUserId } });
    const batch = await prisma.customerImportBatch.create({ data: { publicRef: makePublicRef(RefPrefix.IMPORT_BATCH), fileId: file.id, uploaderUserId, checksum: 'd'.repeat(64), status: 'IMPORTED', totals: {} } });
    await prisma.callingRecord.createMany({ data: Array.from({ length: CUSTOMERS }, (_, i) => ({ batchId: batch.id, sourceRowNumber: i + 2, fullName: `Day Customer ${i}`, mobile: `+9193111${pad(i, 5)}`, pincode: '302001', resolvedCity: 'Jaipur', resolvedState: 'Rajasthan', locationResolved: true })) });

    const runs = await Promise.all([1, 2].map(() => post(`/calling-list/batches/${batch.id}/allocate`, admin)));
    expect(runs.every((r) => r.status === 201 || r.status === 409)).toBe(true);
    const perCaller = await prisma.callingRecord.groupBy({ by: ['assignedTelecallerUserId'], where: { batchId: batch.id }, _count: { _all: true } });
    expect(perCaller.map((g) => g._count._all)).toEqual(Array(TELECALLERS).fill(CUSTOMERS / TELECALLERS));
    expect(await prisma.allocationEvent.count({ where: { callingRecord: { batchId: batch.id } } })).toBe(CUSTOMERS);
  });

  it('all Telecallers work their queue at once; a double tap saves one outcome', async () => {
    const queues = await Promise.all(telecallers.map((t) => api().get('/api/v1/calling/queue').set(auth(t.token)).expect(200)));
    const seen = queues.flatMap((q) => (q.body.data as Array<{ id: string }>).map((r) => r.id));
    expect(new Set(seen).size).toBe(CUSTOMERS);
    const kinds = ['NO_ANSWER_OR_FAILED', 'CONNECTED_INTERESTED', 'FOLLOW_UP', 'DECLINED', 'COMPLETED_NO_FURTHER'];
    const saved = await Promise.all(
      queues.flatMap((q, t) =>
        (q.body.data as Array<{ id: string }>).map(async (r, k) => {
          const outcome = kinds[k % kinds.length];
          const body = { outcome, remarks: 'multi-user test', ...(outcome === 'FOLLOW_UP' ? { followUpAt: new Date(Date.now() + 86_400_000).toISOString() } : {}), ...(outcome === 'CONNECTED_INTERESTED' ? { selectedCardId: cardId } : {}) };
          const key = idem();
          return Promise.all([post(`/calling/records/${r.id}/outcomes`, telecallers[t]!.token, body, key), post(`/calling/records/${r.id}/outcomes`, telecallers[t]!.token, body, key)]);
        }),
      ),
    );
    expect(saved.every((pair) => pair.some((r) => r.status === 201) && pair.every((r) => [201, 409].includes(r.status)))).toBe(true);
    expect(await prisma.callOutcome.count()).toBe(CUSTOMERS);
    expect(await prisma.callingInterest.count()).toBe(TELECALLERS);
    // nobody can act on a colleague's customer
    const other = (queues[0]!.body.data as Array<{ id: string }>)[0]!.id;
    await post(`/calling/records/${other}/outcomes`, telecallers[1]!.token, { outcome: 'DECLINED', remarks: 'x' }).expect(403);
  });

  it('all Advisors submit leads at once; a double submit creates one lead each', async () => {
    await Promise.all(
      advisors.map(async (a, i) => {
        for (let n = 0; n < LEADS_EACH; n++) {
          const id = (await post('/leads/drafts', a.token, { cardId }).expect(201)).body.data.id as string;
          const d = `/leads/drafts/${id}`;
          await patch(`${d}/mobile`, a.token, { mobile: `94111${pad(i * 10 + n, 5)}` });
          await patch(`${d}/details`, a.token, { fullName: 'Ramesh Customer', email: 'ramesh@example.com' });
          await patch(`${d}/pan`, a.token, { pan: 'ABCPR1234K' });
          await patch(`${d}/pincode`, a.token, { pincode: '302001', locationConfirmed: true });
          await patch(`${d}/employment`, a.token, { employmentType: 'SALARIED' });
          await patch(`${d}/income`, a.token, { annualIncomeItr: 850000 });
          await patch(`${d}/declarations`, a.token, { acceptedDeclarationIds: ['D1'], bureauAcknowledged: true });
          const tabs = await Promise.all([post(`${d}/submit`, a.token), post(`${d}/submit`, a.token)]);
          const ok = tabs.find((r) => r.status === 201);
          expect(ok).toBeDefined();
          const appNo = `DAY-${pad(i * 10 + n)}`;
          await post(`/leads/${ok!.body.data.id}/bank-reference`, a.token, { referenceKind: 'APPLICATION_NO', referenceValue: appNo }).expect(201);
          leads.push({ id: ok!.body.data.id, advisor: i, appNo });
        }
      }),
    );
    expect(await prisma.lead.count()).toBe(ADVISORS * LEADS_EACH);
    const list = await api().get('/api/v1/leads').set(auth(advisors[0]!.token)).expect(200);
    expect(list.body.meta.total).toBe(LEADS_EACH);
  });

  it('a bank file applied twice at once makes each activated card claimable once by its Advisor and once by their Manager', async () => {
    const profileId = (await prisma.misImportProfile.findFirstOrThrow({ where: { bankId } })).id;
    await post(`/mis/profiles/${profileId}/approve`, admin, { reason: 'test' }).expect(201);
    const rows = leads.map((l) => ({ 'Application No': l.appNo, CURRENT_STAGE: 'Decisioned Cases', FINAL_DECISION: 'Approved', 'Card Activation Staus': 'V + ACTIVE', CUSTOMER_NAME: 'Ramesh Customer' }));
    const up = await api().post('/api/v1/files/mis').set(auth(admin)).attach('file', await hdfcWorkbook(rows), { filename: 'day.xlsx', contentType: XLSX_TYPE }).expect(201);
    const batchId = (await post('/mis/batches', admin, { bankId, profileId, fileId: up.body.data.id }).expect(201)).body.data.id as string;
    await Promise.all([post(`/mis/batches/${batchId}/apply`, admin), post(`/mis/batches/${batchId}/apply`, admin)]);
    if ((await prisma.misImportBatch.findUniqueOrThrow({ where: { id: batchId } })).stage !== 'APPLIED') await post(`/mis/batches/${batchId}/apply`, admin).expect(201);
    const ents = await prisma.payoutEntitlement.findMany({ select: { leadId: true, state: true, kind: true, advisorUserId: true } });
    expect(ents).toHaveLength(leads.length * 2);
    expect(new Set(ents.map((e) => `${e.leadId}:${e.kind}`)).size).toBe(leads.length * 2);
    for (const l of leads) expect(ents.find((e) => e.leadId === l.id && e.kind === 'REFERRAL')?.advisorUserId).toBe(managers[advisors[l.advisor]!.manager]!.id);
    expect(ents.every((e) => e.state === 'ELIGIBLE_AVAILABLE')).toBe(true);
  });

  it('every Advisor claims from two tabs: one request each', async () => {
    const ents = await prisma.payoutEntitlement.findMany({ select: { id: true, advisorUserId: true } });
    await Promise.all(
      advisors.map(async (a, i) => {
        const entitlementIds = ents.filter((e) => e.advisorUserId === a.id).map((e) => e.id);
        const tabs = await Promise.all([post('/payouts/requests', a.token, { entitlementIds }), post('/payouts/requests', a.token, { entitlementIds })]);
        expect(statuses(tabs)).toEqual([201, 409]);
        payouts.push({ id: tabs.find((r) => r.status === 201)!.body.data.id, advisor: i });
      }),
    );
    expect(await prisma.payoutRequestItem.count({ where: { active: true } })).toBe(leads.length);
  });

  it('approvals and payments race across all requests; every rupee is paid once', async () => {
    await Promise.all(
      payouts.map(async (p) => {
        const mine = managers[advisors[p.advisor]!.manager]!.token;
        const other = managers[1 - advisors[p.advisor]!.manager]!.token;
        expect([403, 404]).toContain((await post(`/payouts/requests/${p.id}/approvals`, other, { decision: 'APPROVED' })).status);
        expect(statuses(await Promise.all([1, 2].map(() => post(`/payouts/requests/${p.id}/approvals`, mine, { decision: 'APPROVED' }))))).toEqual([201, 409]);
        expect(statuses(await Promise.all([1, 2].map(() => post(`/payouts/requests/${p.id}/approvals`, admin, { decision: 'APPROVED', amountInr: PRICE }))))).toEqual([201, 409]);
        const pay = async (n: number) => {
          const proof = await api().post('/api/v1/files/payment_proof').set(auth(accounts)).attach('file', PNG, { filename: `p${p.advisor}-${n}.png`, contentType: 'image/png' }).expect(201);
          return post(`/payouts/requests/${p.id}/payment`, accounts, { paidAt: new Date(Date.now() - 60_000).toISOString(), amountInr: PRICE, transferReference: `UTR-DAY-${p.advisor}-${n}`, method: 'NEFT', proofFileId: proof.body.data.id });
        };
        expect(statuses(await Promise.all([pay(1), pay(2)]))).toEqual([201, 409]);
      }),
    );
    expect((await prisma.payoutRequest.findMany({ select: { state: true } })).map((r) => r.state)).toEqual(Array(ADVISORS).fill('PAID'));
    const paid = await prisma.externalPayment.aggregate({ _sum: { amountInr: true }, _count: { _all: true } });
    expect(paid._count._all).toBe(ADVISORS);
    expect(Number(paid._sum.amountInr)).toBeCloseTo(ADVISORS * PRICE, 2);
    const cards = await prisma.payoutEntitlement.findMany({ where: { kind: 'OWN' }, select: { state: true, amountInr: true } });
    expect(cards.every((c) => c.state === 'PAID')).toBe(true);
    // the split over the cards adds up to what was paid, to the paisa
    expect(cards.reduce((s, c) => s + Math.round(Number(c.amountInr) * 100), 0)).toBe(Math.round(ADVISORS * PRICE * 100));
  });

  it("F-825: both Managers claim their team's shares from two tabs; each share is paid once and the totals agree", async () => {
    const SHARE = 333.33;
    await Promise.all(
      managers.map(async (m, i) => {
        const tabs = await Promise.all([1, 2].map(() => post('/payouts/requests', m.token, { all: true })));
        expect(statuses(tabs)).toEqual([201, 409]);
        const r = tabs.find((t) => t.status === 201)!.body.data as { id: string; itemCount: number };
        expect(r.itemCount).toBe(leads.filter((l) => advisors[l.advisor]!.manager === i).length);
        expect((await post(`/payouts/requests/${r.id}/approvals`, m.token, { decision: 'APPROVED' })).status).toBe(403);
        expect([403, 404]).toContain((await post(`/payouts/requests/${r.id}/approvals`, managers[1 - i]!.token, { decision: 'APPROVED' })).status);
        expect(statuses(await Promise.all([1, 2].map(() => post(`/payouts/requests/${r.id}/approvals`, admin, { decision: 'APPROVED', amountInr: SHARE }))))).toEqual([201, 409]);
        const pay = async (n: number) => {
          const proof = await api().post('/api/v1/files/payment_proof').set(auth(accounts)).attach('file', PNG, { filename: `m${i}-${n}.png`, contentType: 'image/png' }).expect(201);
          return post(`/payouts/requests/${r.id}/payment`, accounts, { paidAt: new Date(Date.now() - 60_000).toISOString(), amountInr: SHARE, transferReference: `UTR-MGR-${i}-${n}`, method: 'NEFT', proofFileId: proof.body.data.id });
        };
        expect(statuses(await Promise.all([pay(1), pay(2)]))).toEqual([201, 409]);
        expect((await api().get('/api/v1/payouts/me/ledger').set(auth(m.token)).expect(200)).body.data.earnings.totalPaidInr).toBe(SHARE);
      }),
    );
    const all = await prisma.payoutEntitlement.findMany({ select: { state: true, amountInr: true } });
    expect(all.every((c) => c.state === 'PAID')).toBe(true);
    expect(all.reduce((s, c) => s + Math.round(Number(c.amountInr) * 100), 0)).toBe(Math.round((ADVISORS * PRICE + 2 * SHARE) * 100));
    // an Advisor's earnings are untouched by the Manager's share
    expect((await api().get('/api/v1/payouts/me/ledger').set(auth(advisors[0]!.token)).expect(200)).body.data.earnings.totalPaidInr).toBe(PRICE);
  });
});
