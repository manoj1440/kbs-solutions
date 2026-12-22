import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { apiToken, assertHealthyPage, login } from './helpers';

const ADMIN = process.env.E2E_ADMIN_MOBILE ?? '9999999999';
const API = process.env.E2E_API_URL ?? 'http://localhost:4000/api/v1';

test('Edit card: the dialog is centred and every label lines up with its field', async ({ page, request }, info) => {
  const name = `E2E Layout ${randomUUID().slice(0, 8)}`;
  const created = await request.post(`${API}/catalogue/cards`, {
    headers: { authorization: `Bearer ${await apiToken(request, ADMIN)}`, 'idempotency-key': randomUUID() },
    data: {
      name,
      joiningFee: 1000,
      annualFee: 1000,
      benefits: ['5% cashback online', 'Lounge access'],
      applyUrl: 'https://bank.example/apply?utm_source=KBS&agent={code}',
      availability: ['302001', '302002'],
      active: true,
    },
  });
  expect(created.ok(), await created.text()).toBeTruthy();

  await login(page, ADMIN);
  await page.goto(`/admin/catalogue?q=${encodeURIComponent(name)}`);
  await page.getByRole('button', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit card' });
  await expect(dialog.getByLabel('Card name')).toHaveValue(name);
  await info.attach('edit-card', { body: await page.screenshot(), contentType: 'image/png' });

  const layout = await dialog.evaluate((d) => {
    const box = d.getBoundingClientRect();
    const labels = [...d.querySelectorAll<HTMLLabelElement>('label[for]')].map((l) => {
      const text = document.createRange();
      text.selectNodeContents(l);
      const field = document.getElementById(l.htmlFor)!.getBoundingClientRect();
      return { label: l.textContent, offset: Math.abs(text.getBoundingClientRect().left - field.left) };
    });
    // fields that share a row start at the same height
    const top = (id: string) => document.getElementById(id)!.getBoundingClientRect().top;
    return {
      centre: Math.abs(box.left + box.width / 2 - document.documentElement.clientWidth / 2),
      labels,
      rows: [['cm-name', 'cm-pc'], ['cm-jf', 'cm-af'], ['cm-ch', 'cm-el']].map(([a, b]) => ({ row: `${a} / ${b}`, offset: Math.abs(top(a!) - top(b!)) })),
      // the header reaches the dialog's right edge (no empty scrollbar strip); 1px is the border
      headerGap: box.right - d.firstElementChild!.getBoundingClientRect().right,
    };
  });
  expect(layout.centre).toBeLessThanOrEqual(8); // the page reserves room for its scrollbar
  expect(layout.labels.length).toBeGreaterThan(8);
  for (const l of layout.labels) expect(l.offset, `label “${l.label}”`).toBeLessThanOrEqual(1);
  if ((page.viewportSize()?.width ?? 0) >= 640)
    for (const r of layout.rows) expect(r.offset, r.row).toBeLessThanOrEqual(1);
  expect(layout.headerGap).toBeLessThanOrEqual(1.5);
  await assertHealthyPage(page);
});

test('dialogs have no empty scrollbar strip on the right', async ({ page }) => {
  await login(page, ADMIN);
  for (const [path, button] of [
    ['/admin/users', 'Create user'],
    ['/admin/mis', 'Upload MIS'],
  ] as const) {
    await page.goto(path);
    await page.getByRole('button', { name: button }).first().click();
    const dialog = page.locator('dialog[open]');
    await expect(dialog).toBeVisible();
    const strip = await dialog.evaluate((d: HTMLDialogElement) => (d.scrollHeight > d.clientHeight ? 0 : d.offsetWidth - d.clientWidth - 2 * parseFloat(getComputedStyle(d).borderLeftWidth)));
    expect(strip, `${button} dialog`).toBeLessThanOrEqual(1);
  }
});
