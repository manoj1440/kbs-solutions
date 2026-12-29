import { randomUUID } from 'node:crypto';

import { STANDARD_MIS_FORMAT } from '@kbs/shared';
import { expect, test } from '@playwright/test';

import { login } from './helpers';

const ADMIN = process.env.E2E_ADMIN_MOBILE ?? '9999999999';

test('a bank sheet that is applied in the background stops saying "Updating leads" when it is done', async ({ page }) => {
  const run = randomUUID().slice(0, 8);
  const headers = Object.values(STANDARD_MIS_FORMAT.fieldMap);
  const rows = Array.from({ length: 40 }, (_, i) => headers.map((h) => (h === STANDARD_MIS_FORMAT.fieldMap.applicationNo ? `E2E${run}${i}` : h === STANDARD_MIS_FORMAT.fieldMap.currentStage ? 'Login' : '')).join(','));
  await login(page, ADMIN);
  await page.goto('/admin/mis');
  await page.getByRole('button', { name: 'Upload MIS' }).click();
  await page.locator('input[type="file"]').setInputFiles({ name: `e2e-${run}.csv`, mimeType: 'text/csv', buffer: Buffer.from([headers.join(','), ...rows].join('\n')) });
  await expect(page).toHaveURL(/\/admin\/mis\/batches\//);
  await expect(page.getByText('No KBS lead', { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Updating leads…')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Update leads' })).toHaveCount(0);
});
