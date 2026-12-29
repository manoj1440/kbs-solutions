import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { apiToken, login } from './helpers';

const ADMIN = process.env.E2E_ADMIN_MOBILE ?? '9999999999';
const API = process.env.E2E_API_URL ?? 'http://localhost:4000/api/v1';

/** What the screens say and keep when the API does not answer (audit 2026-12-29). */
test('sign out: when KBS does not answer, the page stays and says the user is still signed in', async ({ page }) => {
  await login(page, ADMIN);
  await page.goto('/admin/account');
  await page.route('**/api/v1/auth/logout', (r) => r.abort());
  const button = page.getByRole('main').getByRole('button', { name: 'Sign out', exact: true });
  await button.click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('still signed in');
  await expect(page).toHaveURL(/\/admin\/account$/);
  await page.unroute('**/api/v1/auth/logout');
  await button.click();
  await expect(page).toHaveURL(/\/login\?reason=signed-out/);
});

test('edit card: a card that failed to load shows a retry, never an empty form that would wipe it', async ({ page, request }) => {
  const name = `E2E Retry ${randomUUID().slice(0, 8)}`;
  const created = await request.post(`${API}/catalogue/cards`, {
    headers: { authorization: `Bearer ${await apiToken(request, ADMIN)}`, 'idempotency-key': randomUUID() },
    data: { name, annualFee: 999, benefits: ['Lounge access'], applyUrl: 'https://bank.example/apply?agent={code}', availability: ['302001'], active: true },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  await login(page, ADMIN);
  await page.goto(`/admin/catalogue?q=${encodeURIComponent(name)}`);
  await page.route(/\/api\/v1\/catalogue\/cards\/[^/?]+$/, (r) => r.abort());
  await page.getByRole('button', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit card' });
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog.getByLabel('Card name')).toHaveCount(0);
  await page.unroute(/\/api\/v1\/catalogue\/cards\/[^/?]+$/);
  await dialog.getByRole('button', { name: 'Try again' }).click();
  await expect(dialog.getByLabel('Card name')).toHaveValue(name);
  await expect(dialog.getByLabel('Annual fee (₹)')).toHaveValue('999');
});
