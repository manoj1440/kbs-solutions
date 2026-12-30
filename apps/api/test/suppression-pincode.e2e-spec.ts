import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

import type { PrismaService } from '../src/infra/prisma/prisma.service';

import { ADMIN_MOBILE, auth, bootTestApp, idem, loginAs, resetDatabase } from './helpers';

describe('F-306 suppression / F-304 pincode master', () => {
  let app: INestApplication;
  let prisma: PrismaService['client'];
  beforeAll(async () => {
    await resetDatabase(process.env.DATABASE_URL as string);
    ({ app, prisma } = await bootTestApp());
    await prisma.contactSuppression.deleteMany({});
    await prisma.pincodeMaster.deleteMany({});
  });
  afterAll(async () => app.close());

  it('suppresses by mobile, imports a DND list, lists masked, lifts with reason (INV-07: nothing deleted)', async () => {
    const admin = await loginAs(app, prisma, ADMIN_MOBILE);
    const add = await request(app.getHttpServer()).post('/api/v1/suppressions').set(auth(admin.accessToken)).set('idempotency-key', idem()).send({ mobile: '9123456789', reason: 'CUSTOMER_REQUEST' }).expect(201);
    expect(add.body.data.mobileLast4).toBe('6789');
    const csv = Buffer.from('mobile\n9111100001\n09111100002\nnot-a-number\n');
    const up = await request(app.getHttpServer()).post('/api/v1/files/dnd_list').set(auth(admin.accessToken)).attach('file', csv, { filename: 'dnd.csv', contentType: 'text/csv' }).expect(201);
    const imp = await request(app.getHttpServer()).post('/api/v1/suppressions/import').set(auth(admin.accessToken)).set('idempotency-key', idem()).send({ fileId: up.body.data.id }).expect(201);
    expect(imp.body.data).toMatchObject({ added: 2, invalid: 1 });
    const list = await request(app.getHttpServer()).get('/api/v1/suppressions').set(auth(admin.accessToken)).expect(200);
    expect(list.body.meta.total).toBe(3);
    expect(list.body.data[0].mobile).toMatch(/^\+91••••••\d{4}$/);
    await request(app.getHttpServer()).post(`/api/v1/suppressions/${add.body.data.id}/lift`).set(auth(admin.accessToken)).send({ reason: 'customer opted back in' }).expect(201);
    expect(await prisma.contactSuppression.count()).toBe(3);
    const lifted = await prisma.contactSuppression.findUniqueOrThrow({ where: { id: add.body.data.id } });
    expect(lifted.liftedAt).toBeTruthy();
    const active = await request(app.getHttpServer()).get('/api/v1/suppressions').set(auth(admin.accessToken)).expect(200);
    expect(active.body.meta.total).toBe(2);
  });

  it('F-830: a long DND list is saved whole: repeats, lifted numbers and existing customers included; a database error is an error, not "invalid"', async () => {
    const admin = await loginAs(app, prisma, ADMIN_MOBILE);
    const adminId = (await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' } })).id;
    const file = await prisma.storedFile.create({ data: { bucket: 'b', key: `dnd-${idem()}`, sha256: 'x', originalName: 'c.xlsx', contentType: 'text/csv', sizeBytes: 1, purpose: 'CUSTOMER_LIST', uploadedByUserId: adminId } });
    const batch = await prisma.customerImportBatch.create({ data: { publicRef: `KBS-B-DND${Date.now()}`, fileId: file.id, uploaderUserId: adminId, checksum: idem() } });
    const rec = await prisma.callingRecord.create({ data: { batchId: batch.id, sourceRowNumber: 2, fullName: 'Callable', mobile: '+919222000005', pincode: '302001', reviewStatus: 'ACCEPTED' } });
    await prisma.contactSuppression.create({ data: { mobile: '+919222000006', reason: 'CUSTOMER_REQUEST', liftedAt: new Date(), liftReason: 'opted in' } });
    const csv = Buffer.from(`mobile\n${Array.from({ length: 2500 }, (_, i) => 9222000000 + i).join('\n')}\n9222000001\nbad\n`);
    const up = await request(app.getHttpServer()).post('/api/v1/files/dnd_list').set(auth(admin.accessToken)).attach('file', csv, { filename: 'long.csv', contentType: 'text/csv' }).expect(201);
    const run = () => request(app.getHttpServer()).post('/api/v1/suppressions/import').set(auth(admin.accessToken)).set('idempotency-key', idem()).send({ fileId: up.body.data.id });
    const broken = jest.spyOn(prisma, '$transaction').mockRejectedValueOnce(new Error('database gone'));
    expect((await run()).status).toBe(500);
    broken.mockRestore();
    expect((await run().expect(201)).body.data).toMatchObject({ added: 2501, invalid: 1 });
    expect(await prisma.contactSuppression.count({ where: { mobile: { startsWith: '+919222' }, liftedAt: null, reason: 'DND_LIST' } })).toBe(2500);
    expect(await prisma.callingRecord.findUniqueOrThrow({ where: { id: rec.id } })).toMatchObject({ suppressed: true, hiddenReason: 'SUPPRESSED:DND_LIST' });
  });

  it('F-832: lifting do-not-contact brings back only customers hidden by do-not-contact alone', async () => {
    const admin = await loginAs(app, prisma, ADMIN_MOBILE);
    const adminId = (await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' } })).id;
    const file = await prisma.storedFile.create({ data: { bucket: 'b', key: `lift-${idem()}`, sha256: 'x', originalName: 'c.xlsx', contentType: 'text/csv', sizeBytes: 1, purpose: 'CUSTOMER_LIST', uploadedByUserId: adminId } });
    const batch = await prisma.customerImportBatch.create({ data: { publicRef: `KBS-B-LFT${Date.now()}`, fileId: file.id, uploaderUserId: adminId, checksum: idem() } });
    const hidden = (reason: string) => ({ hiddenAt: new Date(), hiddenReason: reason });
    const mk = (n: number, data: object) => prisma.callingRecord.create({ data: { batchId: batch.id, sourceRowNumber: n, fullName: `Lift ${n}`, mobile: '+919333000001', pincode: '302001', ...data } });
    const answered = (callingRecordId: string, doNotContact: boolean) => prisma.callOutcome.create({ data: { callingRecordId, telecallerUserId: adminId, outcome: 'DECLINED', doNotContact } });
    const fresh = await mk(1, {});
    const askedOnCall = await mk(2, { interactionStatus: 'DECLINED', ...hidden('DECLINED') });
    await answered(askedOnCall.id, true);
    const declined = await mk(3, { interactionStatus: 'DECLINED', ...hidden('DECLINED') });
    await answered(declined.id, false);
    const completed = await mk(4, { interactionStatus: 'COMPLETED', ...hidden('COMPLETED_NO_FURTHER') });
    const excluded = await mk(5, { reviewStatus: 'EXCLUDED', ...hidden('EXCLUDED_BY_ADMIN') });
    const restricted = await mk(6, { restrictedAt: new Date(), ...hidden('RETENTION_RESTRICTED') });
    const add = await request(app.getHttpServer()).post('/api/v1/suppressions').set(auth(admin.accessToken)).set('idempotency-key', idem()).send({ mobile: '9333000001', reason: 'CUSTOMER_REQUEST' }).expect(201);
    expect(await prisma.callingRecord.count({ where: { mobile: '+919333000001', suppressed: true, hiddenAt: { not: null } } })).toBe(6);
    const r = await request(app.getHttpServer()).post(`/api/v1/suppressions/${add.body.data.id}/lift`).set(auth(admin.accessToken)).send({ reason: 'customer opted back in' }).expect(201);
    expect(r.body.data.backInQueue).toBe(2);
    expect(await prisma.callingRecord.count({ where: { mobile: '+919333000001', suppressed: true } })).toBe(0);
    const now = (id: string) => prisma.callingRecord.findUniqueOrThrow({ where: { id } });
    expect(await now(fresh.id)).toMatchObject({ hiddenAt: null, hiddenReason: null, interactionStatus: 'UNTOUCHED' });
    expect(await now(askedOnCall.id)).toMatchObject({ hiddenAt: null, hiddenReason: null, interactionStatus: 'FOLLOW_UP' });
    expect(await now(declined.id)).toMatchObject({ hiddenAt: expect.any(Date), hiddenReason: 'DECLINED', interactionStatus: 'DECLINED' });
    expect(await now(completed.id)).toMatchObject({ hiddenAt: expect.any(Date), hiddenReason: 'COMPLETED_NO_FURTHER' });
    expect((await now(excluded.id)).hiddenAt).not.toBeNull();
    expect((await now(restricted.id)).hiddenAt).not.toBeNull();
  });

  it('pincode master import resolves city/state; unknown pincode → resolved=false (Location unavailable)', async () => {
    const admin = await loginAs(app, prisma, ADMIN_MOBILE);
    const csv = Buffer.from('CircleName,OfficeName,Pincode,District,StateName\nRajasthan,Jaipur GPO,302001,Jaipur,Rajasthan\nRajasthan,MI Road,302001,Jaipur,Rajasthan\nDelhi,Connaught Place,110001,Central Delhi,Delhi\nX,Bad,ABC,Bad,Bad\n');
    const up = await request(app.getHttpServer()).post('/api/v1/files/pincode_master').set(auth(admin.accessToken)).attach('file', csv, { filename: 'pincodes.csv', contentType: 'text/csv' }).expect(201);
    const imp = await request(app.getHttpServer()).post('/api/v1/pincodes/import').set(auth(admin.accessToken)).set('idempotency-key', idem()).send({ fileId: up.body.data.id }).expect(201);
    expect(imp.body.data).toMatchObject({ upserted: 3, invalid: 1 });
    const hit = await request(app.getHttpServer()).get('/api/v1/pincodes/302001').set(auth(admin.accessToken)).expect(200);
    expect(hit.body.data).toMatchObject({ resolved: true, district: 'Jaipur', state: 'Rajasthan', offices: ['Jaipur GPO', 'MI Road'] });
    const miss = await request(app.getHttpServer()).get('/api/v1/pincodes/999999').set(auth(admin.accessToken)).expect(200);
    expect(miss.body.data.resolved).toBe(false);
    // re-import is idempotent
    const imp2 = await request(app.getHttpServer()).post('/api/v1/pincodes/import').set(auth(admin.accessToken)).set('idempotency-key', idem()).send({ fileId: up.body.data.id }).expect(201);
    expect(imp2.body.data.upserted).toBe(3);
    expect(await prisma.pincodeMaster.count()).toBe(3);
  });
});
