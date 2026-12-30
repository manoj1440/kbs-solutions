import { randomUUID } from 'node:crypto';

import { expect, type APIRequestContext, test } from '@playwright/test';

import { clearOtp, login } from './helpers';

const ADMIN = process.env.E2E_ADMIN_MOBILE ?? '9999999999';
const DB = process.env.E2E_DB_URL;
const API = process.env.E2E_API_URL ?? 'http://localhost:4000/api/v1';

/** A throw-away Manager, so "sign out everywhere" never ends the shared Admin's sessions in parallel tests. */
async function freshManager(request: APIRequestContext) {
  clearOtp(ADMIN);
  const ch = await (await request.post(`${API}/auth/otp/request`, { data: { mobile: ADMIN, purpose: 'LOGIN' } })).json();
  const v = await (await request.post(`${API}/auth/otp/verify`, { data: { challengeId: ch.data.challengeId, code: '000000', platform: 'ANDROID' } })).json();
  const mobile = `98${String(Date.now()).slice(-6)}${Math.floor(Math.random() * 90 + 10)}`;
  const r = await request.post(`${API}/users`, { headers: { authorization: `Bearer ${v.data.accessToken}`, 'idempotency-key': randomUUID() }, data: { role: 'MANAGER', fullName: 'E2E Session Manager', mobile } });
  expect(r.ok(), await r.text()).toBeTruthy();
  return mobile;
}

/** F-804 AUTH-01: the web keeps a signed-in user signed in past the access-token lifetime and explains when it ends. */
test.describe('web session continuity', () => {
  test('a lapsed access cookie is renewed silently; the user stays on the page they asked for', async ({ page, context }) => {
    await login(page, ADMIN);
    await context.clearCookies({ name: 'kbs_access' }); // what the browser does when the 15-minute cookie expires
    await page.goto('/admin/leads?page=1');
    await expect(page).toHaveURL(/\/admin\/leads\?page=1$/);
    expect((await context.cookies()).some((c) => c.name === 'kbs_access')).toBe(true);
  });

  test('a session that really ended goes to login with an explanation, then back to the page', async ({ page, context, request }) => {
    test.skip(!DB && !process.env.E2E_PG_CONTAINER, 'needs E2E_DB_URL or E2E_PG_CONTAINER to clear OTP cooldowns');
    const mobile = await freshManager(request);
    await login(page, mobile);
    await page.goto('/manager/account');
    await page.getByRole('button', { name: 'Sign out of all devices' }).click();
    await page.getByRole('button', { name: 'Yes, sign out everywhere' }).click();
    await expect(page).toHaveURL(/reason=signed-out/);
    await expect(page.getByRole('status').first()).toContainText('signed out');
    await context.clearCookies();
    await page.goto('/manager/leads');
    await expect(page).toHaveURL(/\/login\?reason=required&next=%2Fmanager%2Fleads/);
    clearOtp(mobile);
    await page.locator('input').first().fill(mobile);
    await page.getByRole('button', { name: /otp/i }).click();
    await page.getByLabel('Digit 1').waitFor();
    await page.getByLabel('Digit 1').fill('000000'); // in one go: box by box races with the form moving the focus
    await page.getByRole('button', { name: /verify|log in|continue/i }).click().catch(() => undefined);
    await expect(page).toHaveURL(/\/manager\/leads$/);
  });

  test('F-832: while the server is starting the page waits, sends one renewal and continues', async ({ page, context }) => {
    await login(page, ADMIN);
    await context.clearCookies({ name: 'kbs_access' });
    let asked = 0;
    let renewals = 0;
    await page.route('**/api/v1/health', (r) => (++asked <= 2 ? r.abort() : r.continue()));
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/auth/refresh')) renewals++;
    });
    await page.goto('/admin/leads?page=1');
    await expect(page.getByRole('heading', { name: 'KBS is starting' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    expect(renewals).toBe(0);
    await expect(page).toHaveURL(/\/admin\/leads\?page=1$/, { timeout: 20_000 });
    expect(renewals).toBe(1);
  });

  test('next cannot leave the site', async ({ page }) => {
    clearOtp(ADMIN);
    await page.goto('/login?next=//evil.example/x');
    await page.locator('input').first().fill(ADMIN);
    await page.getByRole('button', { name: /otp/i }).click();
    await page.getByLabel('Digit 1').waitFor();
    await page.getByLabel('Digit 1').fill('000000'); // in one go: box by box races with the form moving the focus
    await page.getByRole('button', { name: /verify|log in|continue/i }).click().catch(() => undefined);
    await expect(page).toHaveURL(/localhost:\d+\/admin$/);
  });
});

test('a wrong code before the right one does not stop the session from being renewed later', async ({ page }) => {
  await page.clock.install();
  clearOtp(ADMIN);
  await page.goto('/login');
  await page.locator('input').first().fill(ADMIN);
  await page.getByRole('button', { name: /otp/i }).click();
  await page.getByLabel('Digit 1').waitFor();
  const enter = async (digit: string) => {
    const answer = page.waitForResponse('**/auth/otp/verify');
    await page.getByLabel('Digit 1').fill(digit.repeat(6)); // like a paste: the form spreads it over the boxes
    await page.getByRole('button', { name: /verify|log in|continue/i }).click();
    return (await answer).status();
  };
  expect(await enter('9')).toBeGreaterThanOrEqual(400);
  await expect(page.locator('p[role="alert"]')).toBeVisible();
  await expect(page.getByRole('button', { name: /verify|log in|continue/i })).toBeEnabled();
  const workspace = page.waitForResponse('**/notifications/unread-count');
  expect(await enter('0')).toBe(201);
  await workspace; // it runs its timers from here
  const renewed = page.waitForResponse('**/api/v1/auth/refresh');
  await page.clock.runFor(14 * 60_000);
  expect((await renewed).status()).toBe(201);
});

/** Found on live 2026-12-29: an Admin page left open after its session ended asked for a new token every minute for two days. */
test('a session that ended is asked for once, not every minute; coming back to the tab asks again', async ({ page }) => {
  await page.clock.install();
  await login(page, ADMIN);
  const first = page.waitForResponse((r) => r.url().endsWith('/notifications/unread-count') && page.url().endsWith('/admin/account'));
  await page.goto('/admin/account');
  await first; // the page runs its timers from here
  let asked = 0;
  await page.route('**/api/v1/auth/refresh', (r) => {
    asked += 1;
    return r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { code: 'AUTH_SESSION_REVOKED', message: 'Session expired.' } }) });
  });
  await page.route('**/api/v1/notifications/unread-count', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { code: 'AUTH_REQUIRED', message: 'Please log in.' } }) }));
  for (let minute = 0; minute < 30; minute++) {
    const poll = page.waitForResponse('**/notifications/unread-count');
    await page.clock.runFor(60_000);
    await poll;
  }
  expect(asked).toBe(1);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => asked).toBe(2);
});

/** Found on live 2026-12-30: a sleeping laptop wakes for seconds, the page renewed its token, and the reply was lost. The old token then ended the session. */
test('a page nobody is looking at does not renew the session; coming back renews it once', async ({ page }) => {
  await page.clock.install();
  await login(page, ADMIN);
  const first = page.waitForResponse((r) => r.url().endsWith('/notifications/unread-count') && page.url().endsWith('/admin/account'));
  await page.goto('/admin/account');
  await first; // the page runs its timers from here
  const show = (state: 'hidden' | 'visible') =>
    page.evaluate((s) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => s });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  const sent: string[] = [];
  page.on('request', (r) => {
    if (/\/auth\/refresh$|\/unread-count$/.test(r.url())) sent.push(r.url().split('/').pop()!);
  });
  await show('hidden');
  await page.clock.runFor(40 * 60_000);
  expect(sent).toEqual([]);
  const renewed = page.waitForResponse('**/api/v1/auth/refresh');
  await show('visible');
  expect((await renewed).status()).toBe(201);
  await expect.poll(() => [...sent].sort()).toEqual(['refresh', 'unread-count']);
});
