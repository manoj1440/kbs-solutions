import { randomUUID } from 'node:crypto';

import { STANDARD_MIS_FORMAT } from '@kbs/shared';
import { type APIRequestContext, expect, test } from '@playwright/test';

import { apiToken, assertHealthyPage, login, runSql } from './helpers';

const ADMIN = process.env.E2E_ADMIN_MOBILE ?? '9999999999';
const API = process.env.E2E_API_URL ?? 'http://localhost:4000/api/v1';

/** Two leads of one Advisor; the bank confirmed the first one's reference and reported its card active, so it has a payout. */
async function wrongMatch(request: APIRequestContext) {
  const run = randomUUID().slice(0, 8).toUpperCase();
  const [advisor, card, wrong, right] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const lead = (id: string, ref: string, name: string) => `INSERT INTO "Lead" (id, "publicRef", "advisorUserId", "reportingParentUserIdSnapshot", "cardId", "bankId", "customerFullName", "customerMobile", pincode, "employmentType", "annualIncomeItr", declarations, "bureauAckAt", "idempotencyKey", "updatedAt")
    SELECT '${id}', '${ref}', '${advisor}', '${advisor}', '${card}', id, '${name}', '+919333300001', '302001', 'SALARIED', 500000, '{}', now(), '${id}', now() FROM "Bank" WHERE code = 'HDFC';`;
  runSql(`INSERT INTO "User" (id, "publicRef", mobile, role, status, "fullName", "updatedAt") VALUES ('${advisor}', 'KBS-U-${run}', '+9193${String(Date.now()).slice(-8)}', 'ADVISOR', 'ACTIVE', 'E2E Match Advisor', now());
    INSERT INTO "CreditCard" (id, "bankId", name, status, "updatedAt") SELECT '${card}', id, 'E2E Card ${run}', 'PUBLISHED', now() FROM "Bank" WHERE code = 'HDFC';
    ${lead(wrong, `KBS-L-W${run}`, 'Wrong Customer')} ${lead(right, `KBS-L-R${run}`, 'Right Customer')}
    INSERT INTO "BankApplicationLinkage" (id, "leadId", "bankId", "referenceKind", "referenceValue", source, "verificationStatus", "enteredByUserId")
      SELECT '${randomUUID()}', '${wrong}', id, 'APPLICATION_NO', 'APP${run}', 'ADVISOR_ENTERED', 'UNVERIFIED', '${advisor}' FROM "Bank" WHERE code = 'HDFC';`);
  const auth = () => ({ authorization: `Bearer ${token}`, 'idempotency-key': randomUUID() });
  const token = await apiToken(request, ADMIN);
  const f = STANDARD_MIS_FORMAT.fieldMap;
  const headers = Object.values(f);
  const row = headers.map((h) => ({ [f.applicationNo]: `APP${run}`, [f.currentStage]: 'Card dispatched', [f.finalDecision]: 'Approve', [f.cardActivationStatus]: 'V + ACTIVE' })[h] ?? '');
  const up = await request.post(`${API}/files/mis`, { headers: auth(), multipart: { file: { name: `match-${run}.csv`, mimeType: 'text/csv', buffer: Buffer.from([headers.join(','), row.join(',')].join('\n')) } } });
  expect(up.ok(), await up.text()).toBeTruthy();
  const banks = await (await request.get(`${API}/catalogue/banks`, { headers: auth() })).json();
  const bankId = banks.data.find((b: { code: string }) => b.code === 'HDFC').id;
  const batch = await request.post(`${API}/mis/batches`, { headers: auth(), data: { bankId, fileId: (await up.json()).data.id } });
  expect(batch.ok(), await batch.text()).toBeTruthy();
  const applied = await request.post(`${API}/mis/batches/${(await batch.json()).data.id}/apply`, { headers: auth() });
  expect(applied.ok(), await applied.text()).toBeTruthy();
  return { wrong, right, rightRef: `KBS-L-R${run}`, reference: `APP${run}` };
}

test('the Admin sees what correcting a bank match changes, then moves it to the right lead', async ({ page, request }) => {
  const m = await wrongMatch(request);
  await login(page, ADMIN);
  await page.goto(`/admin/leads/${m.wrong}`);
  await page.getByRole('button', { name: 'Correct match' }).click();
  const dialog = page.getByRole('dialog', { name: 'Correct bank match' });
  await expect(dialog.getByText('Unpaid payout of E2E Match Advisor is cancelled.')).toBeVisible();
  await expect(dialog.getByText(m.reference)).toBeVisible();

  const save = dialog.getByRole('button', { name: /(Remove|Move) match/ });
  await expect(save).toBeDisabled(); // no reason yet
  await dialog.getByLabel('Reason (required)').fill('the bank sheet shows Right Customer');
  await expect(save).toBeEnabled();
  await dialog.getByLabel('Right lead (optional)').fill('KBS-L-NOBODY');
  await expect(dialog.getByText('No lead has the ID KBS-L-NOBODY.')).toBeVisible();
  await expect(save).toBeDisabled();
  await dialog.getByLabel('Right lead (optional)').fill(m.rightRef.toLowerCase());
  await expect(dialog.getByText('Right Customer', { exact: true })).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/match-${test.info().project.name}.png` });
  await dialog.getByRole('button', { name: 'Move match' }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByText(`Match moved to ${m.rightRef}.`)).toBeVisible();
  await expect(page.getByText('No bank update for this lead yet.').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Correct match' })).toHaveCount(0);
  await assertHealthyPage(page);
  await page.goto(`/admin/leads/${m.right}`);
  await expect(page.getByText(m.reference).first()).toBeVisible();
  await expect(page.getByText('V + ACTIVE').first()).toBeVisible();
});

test('a match whose payout is already paid cannot be corrected, and the window says why', async ({ page, request }) => {
  const m = await wrongMatch(request);
  runSql(`UPDATE "PayoutEntitlement" SET state = 'PAID' WHERE "leadId" = '${m.wrong}';`);
  await login(page, ADMIN);
  await page.goto(`/admin/leads/${m.wrong}`);
  await page.getByRole('button', { name: 'Correct match' }).click();
  const dialog = page.getByRole('dialog', { name: 'Correct bank match' });
  await expect(dialog.getByText('is already paid')).toBeVisible();
  await expect(dialog.getByRole('button', { name: /match$/ })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
});

test('a lead with two bank applications: the Admin has to say which one is wrong', async ({ page, request }) => {
  const m = await wrongMatch(request);
  let sent: unknown;
  await page.route('**/bank-match-correction*', async (route) => {
    if (route.request().method() === 'GET') {
      const answer = await (await route.fetch()).json();
      answer.data.applications.push([{ kind: 'APPLICATION_REFERENCE_NUMBER', value: 'ARN-OTHER' }]);
      return route.fulfill({ json: answer });
    }
    sent = route.request().postDataJSON();
    return route.fulfill({ status: 409, json: { error: { code: 'CONFLICT', message: 'Refused for the test.' } } });
  });
  await login(page, ADMIN);
  await page.goto(`/admin/leads/${m.wrong}`);
  await page.getByRole('button', { name: 'Correct match' }).click();
  const dialog = page.getByRole('dialog', { name: 'Correct bank match' });
  await dialog.getByLabel('Reason (required)').fill('second number is not theirs');
  await expect(dialog.getByRole('button', { name: 'Remove match' })).toBeDisabled();
  await dialog.getByLabel('Which reference is wrong?').selectOption('ARN-OTHER');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/two-${test.info().project.name}.png` });
  await dialog.getByRole('button', { name: 'Remove match' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Refused for the test.'); // the window stays open with what was typed
  expect(sent).toEqual({ reason: 'second number is not theirs', reference: 'ARN-OTHER' });
});
