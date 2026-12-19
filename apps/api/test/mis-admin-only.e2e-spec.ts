import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { makePublicRef, RefPrefix } from '@kbs/shared';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

import type { PrismaService } from '../src/infra/prisma/prisma.service';

import { ADMIN_MOBILE, auth, bootTestApp, idem, loginAs, resetDatabase, setupManagerAndTelecaller } from './helpers';
import { hdfcWorkbook, type MisRowInput, XLSX_TYPE } from './mis-fixture';

/** MIS as a word, or a batch reference. Enum keys of the API (`BANK_MIS`, `misMatched`) are never shown, so they may stay. */
const MIS_TRACE = /\bmis\b|KBS-M-/i;

/**
 * F-826 (owner decision): only the Admin panel speaks of MIS; every other role reads the lead's status and nothing about its
 * source. A Telecaller whose customer the bank has updated is covered in `calling-interest-mis`.
 */
describe('F-826 MIS stays in the Admin panel', () => {
  let app: INestApplication;
  let prisma: PrismaService['client'];
  let leadId: string;
  let requestId: string;
  let batchId: string;
  const ids: Record<'manager' | 'advisor' | 'telecaller', string> = { manager: '', advisor: '', telecaller: '' };
  const tokens: Record<'admin' | 'manager' | 'advisor' | 'telecaller' | 'accounts', string> = { admin: '', manager: '', advisor: '', telecaller: '', accounts: '' };
  const api = () => request(app.getHttpServer());
  const post = (path: string, token: string, body: object) => api().post(`/api/v1${path}`).set(auth(token)).set('idempotency-key', idem()).send(body);
  const get = async (path: string, role: keyof typeof tokens) => {
    const r = await api().get(`/api/v1${path}`).set(auth(tokens[role]));
    expect({ role, path, status: r.status }).toEqual({ role, path, status: 200 });
    return r.body;
  };

  async function applyMis(rows: MisRowInput[], name: string) {
    const hdfcId = (await prisma.bank.findUniqueOrThrow({ where: { code: 'HDFC' } })).id;
    const profileId = (await prisma.misImportProfile.findFirstOrThrow({ where: { bankId: hdfcId } })).id;
    const up = await api().post('/api/v1/files/mis').set(auth(tokens.admin)).attach('file', await hdfcWorkbook(rows), { filename: name, contentType: XLSX_TYPE }).expect(201);
    const b = (await post('/mis/batches', tokens.admin, { bankId: hdfcId, profileId, fileId: up.body.data.id }).expect(201)).body.data;
    if (b.stage === 'MAPPED') {
      await post(`/mis/batches/${b.id}/preview`, tokens.admin, {}).expect(201);
      await post(`/mis/batches/${b.id}/apply`, tokens.admin, {}).expect(201);
    }
    return b.id as string;
  }

  beforeAll(async () => {
    await resetDatabase(process.env.DATABASE_URL as string);
    ({ app, prisma } = await bootTestApp());
    tokens.admin = (await loginAs(app, prisma, ADMIN_MOBILE)).accessToken;
    const hdfcId = (await prisma.bank.findUniqueOrThrow({ where: { code: 'HDFC' } })).id;
    await api().put('/api/v1/config/network.enforceForTelecallers').set(auth(tokens.admin)).send({ value: false, reason: 'test' }).expect(200);
    await post(`/mis/profiles/${(await prisma.misImportProfile.findFirstOrThrow({ where: { bankId: hdfcId } })).id}/approve`, tokens.admin, { reason: 'test' }).expect(201);
    const team = await setupManagerAndTelecaller(app, prisma, '82601');
    tokens.manager = team.manager.accessToken;
    ids.manager = team.managerId;
    ids.telecaller = team.telecallerId;
    await prisma.trainingEnrollment.update({ where: { telecallerUserId: team.telecallerId }, data: { status: 'PASSED', passedAt: new Date(), firstLoginAt: new Date() } });
    tokens.telecaller = (await loginAs(app, prisma, team.telecallerMobile)).accessToken;
    const mkUser = async (mobile: string, role: 'ADVISOR' | 'ACCOUNTS') => prisma.user.create({ data: { publicRef: makePublicRef(RefPrefix.USER), mobile: `+91${mobile}`, role, status: 'ACTIVE', fullName: `${role} 826` } });
    await mkUser('9555826009', 'ACCOUNTS');
    tokens.accounts = (await loginAs(app, prisma, '9555826009')).accessToken;
    const adv = await mkUser('9555826001', 'ADVISOR');
    ids.advisor = adv.id;
    await prisma.advisorProfile.create({ data: { userId: adv.id, onboardingStep: 'COMPLETE' } });
    await prisma.reportingAssignment.create({ data: { childUserId: adv.id, parentUserId: ids.manager, source: 'AGENT_CODE', status: 'ACTIVE' } });
    tokens.advisor = (await loginAs(app, prisma, '9555826001')).accessToken;

    const card = await prisma.creditCard.create({ data: { bankId: hdfcId, name: 'HDFC Test', status: 'PUBLISHED' } });
    const mkLead = async (n: number, appNo?: string) => {
      const l = await prisma.lead.create({ data: { publicRef: makePublicRef(RefPrefix.LEAD), advisorUserId: adv.id, reportingParentUserIdSnapshot: ids.manager, bankId: hdfcId, cardId: card.id, customerFullName: `Customer ${n}`, customerMobile: `+91955570082${n}`, pincode: '302001', employmentType: 'SALARIED', annualIncomeItr: 500000, declarations: {}, bureauAckAt: new Date(), idempotencyKey: idem() } });
      // resolved by the Admin from the quarantine list: the activity line must not say so
      if (appNo) await prisma.bankApplicationLinkage.create({ data: { leadId: l.id, bankId: hdfcId, referenceKind: 'APPLICATION_NO', referenceValue: appNo, source: 'MIS_RESOLVED_BY_ADMIN' } });
      return l.id;
    };
    leadId = await mkLead(1, 'APP-826');
    await mkLead(2);

    await api().put('/api/v1/config/mis.actionableRules').set(auth(tokens.admin)).send({ value: [{ bankCode: 'HDFC', field: 'curableFlag', pattern: '^Y', label: 'Collect the pending document', owner: 'ADVISOR', cta: 'CONTACT_CUSTOMER' }], reason: 'test rule' }).expect(200);
    await applyMis([{ 'Application No': 'APP-826', CURRENT_STAGE: 'In progress', FINAL_DECISION: 'Inprocess', CURABLE_FLAG: 'Y', CUSTOMER_NAME: 'Customer 1' }], 'a.xlsx');
    const active: MisRowInput = { 'Application No': 'APP-826', CURRENT_STAGE: 'Decisioned Cases', FINAL_DECISION: 'Approve', 'Card Activation Staus': 'V + ACTIVE', CURABLE_FLAG: 'Y', CUSTOMER_NAME: 'Customer 1' };
    batchId = await applyMis([active], 'b.xlsx');
    await applyMis([active, { 'Application No': 'NOT-OURS', CURRENT_STAGE: 'x', CUSTOMER_NAME: 'Someone' }], 'c.xlsx'); // a repeat: not a change, so not in anyone's history but the Admin's
    const own = await prisma.payoutEntitlement.findFirstOrThrow({ where: { leadId, kind: 'OWN' } });
    requestId = (await post('/payouts/requests', tokens.advisor, { entitlementIds: [own.id] }).expect(201)).body.data.id;
    await post(`/payouts/requests/${requestId}/approvals`, tokens.manager, { decision: 'APPROVED' }).expect(201);
    await post(`/payouts/requests/${requestId}/approvals`, tokens.admin, { decision: 'APPROVED', amountInr: 500 }).expect(201);
    // the bank takes it back: the review wording now sits on the payout and its request
    await applyMis([{ ...active, 'Card Activation Staus': 'INACTIVE' }], 'd.xlsx');
  });
  afterAll(async () => app.close());

  it('no response to a Manager, Advisor, Accounts user or Telecaller mentions MIS or a batch', async () => {
    const lead = [`/leads`, `/leads/${leadId}`, `/leads/${leadId}/mis-history`, `/leads/filters`, `/leads/summary`];
    const payout = ['/payouts/entitlements', `/payouts/requests/${requestId}`, '/payouts/requests'];
    const ent = (await prisma.payoutEntitlement.findFirstOrThrow({ where: { leadId, kind: 'OWN' } })).id;
    const reads: Record<'manager' | 'advisor' | 'accounts' | 'telecaller', string[]> = {
      manager: [...lead, ...payout, `/payouts/entitlements/${ent}/events`, '/payouts/me/ledger', '/pending-actions', '/notifications', '/dashboards/manager', '/dashboards/manager/advisors', '/dashboards/payouts', '/payouts/exceptions', '/calling/team/overview', '/calling/interests'],
      advisor: [...lead, ...payout, `/payouts/entitlements/${ent}/events`, '/payouts/me/ledger', '/pending-actions', '/notifications', '/me/team'],
      accounts: [...payout, `/payouts/entitlements/${ent}/events`, '/dashboards/payouts', '/payouts/exceptions', '/notifications'],
      telecaller: ['/calling/interests', '/calling/me/performance', '/notifications'],
    };
    for (const [role, paths] of Object.entries(reads) as Array<[keyof typeof reads, string[]]>)
      for (const path of paths) {
        const text = JSON.stringify(await get(path, role));
        const at = text.search(MIS_TRACE);
        expect({ role, path, found: at < 0 ? null : text.slice(Math.max(0, at - 60), at + 60) }).toEqual({ role, path, found: null });
        expect(text).not.toContain(batchId);
      }
  });

  it('they still get the whole status: values, remarks, reference, what changed and when', async () => {
    for (const role of ['manager', 'advisor'] as const) {
      const d = (await get(`/leads/${leadId}`, role)).data;
      expect(d).toMatchObject({ stage: { display: 'Decisioned Cases', batchRef: null }, decision: { display: 'Approve' }, activation: { display: 'INACTIVE' }, bankApplicationNo: 'APP-826', bankReference: { value: 'APP-826' }, bankStatus: { matched: true, raw: null } });
      expect(d.lastMatchedAt).toEqual(expect.any(String));
      const h = (await get(`/leads/${leadId}/mis-history`, role)).data as Array<{ batchId: string; changes: Array<{ field: string; changeKind: string }> }>;
      expect(h).toHaveLength(3); // the repeat is not a change
      expect(new Set(h.map((g) => g.batchId)).size).toBe(3); // list keys stay unique
      expect(h[0].changes).toMatchObject([{ field: 'cardActivationStatus', changeKind: 'CHANGED' }]);
    }
  });

  it('the Admin keeps everything: batch, uploader, raw columns, evidence', async () => {
    const d = (await get(`/leads/${leadId}`, 'admin')).data;
    expect(d.bankStatus.lastMatchedBatchRef).toMatch(/^KBS-M-/);
    expect(d.stage.batchRef).toMatch(/^KBS-M-/);
    expect(d.bankStatus.raw.CURRENT_STAGE).toBe('Decisioned Cases');
    const h = (await get(`/leads/${leadId}/mis-history`, 'admin')).data;
    expect(h).toHaveLength(4);
    expect(h[0]).toMatchObject({ publicRef: expect.stringMatching(/^KBS-M-/), uploaderRole: 'ADMIN' });
    expect((await get('/payouts/entitlements', 'admin')).data[0].evidence.batchRef).toMatch(/^KBS-M-/);
    expect((await get('/mis/freshness', 'admin')).data.banks.length).toBeGreaterThan(0);
  });

  it('messages stored before the change are reworded by the migration, with the bank values kept', async () => {
    const mk = (kind: 'MIS_MATCHED' | 'MIS_CHANGED' | 'LEAD_CREATED', title: string, body: string) => prisma.notification.create({ data: { recipientUserId: ids.advisor, kind, title, body, dedupeKey: idem() } });
    const old = await Promise.all([
      mk('MIS_MATCHED', 'Matched in bank MIS', 'KBS-L-AAAA1111 matched in bank MIS (batch KBS-M-XYZ12345, 19 Dec 2026): Final decision = "Approve (MIS)"'),
      mk('MIS_CHANGED', 'Bank MIS updated', 'Bank MIS updated KBS-L-AAAA1111 (batch KBS-M-XYZ12345, 19 Dec 2026): Card activation reported as "ACTIVE"'),
      mk('MIS_CHANGED', 'Bank MIS updated', 'Asha Rao — Final decision: Approved (MIS KBS-M-XYZ12345).'),
      mk('MIS_CHANGED', 'Bank MIS updated', 'Asha Rao — matched in bank MIS (MIS KBS-M-XYZ12345).'),
      mk('LEAD_CREATED', 'Lead saved in KBS', 'KBS-L-AAAA1111 · Gold. Bank status appears only after the bank MIS upload.'),
    ]);
    const ent = await prisma.payoutEntitlement.findFirstOrThrow({ where: { leadId, kind: 'OWN' } });
    await prisma.payoutEntitlement.update({ where: { id: ent.id }, data: { reviewReason: 'MIS now reports cardActivationStatus = "INACTIVE" (was "V + ACTIVE")' } });
    const sql = readFileSync(join(__dirname, '../../../packages/db/prisma/migrations/20261219120000_plain_bank_status_text/migration.sql'), 'utf8').replace(/^--.*$/gm, '');
    for (const statement of sql.split(/;\s*$/m).filter((x) => x.trim())) await prisma.$executeRawUnsafe(statement);
    const body = async (i: number) => (await prisma.notification.findUniqueOrThrow({ where: { id: old[i].id } })).body;
    expect(await body(0)).toBe('Bank status updated for KBS-L-AAAA1111: Final decision = "Approve (MIS)"'); // the bank's own words stay
    expect(await body(1)).toBe('Bank status updated for KBS-L-AAAA1111: Card activation reported as "ACTIVE"');
    expect(await body(2)).toBe('Asha Rao — Final decision: Approved.');
    expect(await body(3)).toBe('Asha Rao — the bank has the application.');
    expect(await body(4)).toBe('KBS-L-AAAA1111 · Gold. The bank status appears here once the bank reports it.');
    expect(await prisma.notification.count({ where: { title: { contains: 'MIS' }, kind: { not: 'MIS_IMPORT_RESULT' } } })).toBe(0);
    expect((await prisma.payoutEntitlement.findUniqueOrThrow({ where: { id: ent.id } })).reviewReason).toBe('Bank now reports card activation = "INACTIVE" (was "V + ACTIVE")');
  });
});
