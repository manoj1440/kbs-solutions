import { type BrowserContext, expect, type Page, test } from '@playwright/test';

import { assertHealthyPage, ensureTelecaller, login } from './helpers';

const ADMIN = process.env.E2E_ADMIN_MOBILE ?? '9999999999';

/** F-901: every Admin workspace page renders without errors or page overflow at desktop and phone widths. */
const PAGES = [
  '/admin',
  '/admin/leads',
  '/admin/onboarding',
  '/admin/agent-codes',
  '/admin/users',
  '/admin/calling-list',
  '/admin/calling-list?status=UNTOUCHED&pincode=3',
  '/admin/calling-list/performance',

  '/admin/catalogue',
  '/admin/mis',
  '/admin/payouts/requests',
  '/admin/payouts/requests?queue=exceptions',
  '/admin/payouts/entitlements',
  '/admin/dashboards',
  '/admin/dashboards/telecallers',
  '/admin/dashboards/managers',
  '/admin/dashboards/advisors',
  '/admin/dashboards/bank-card-mix',
  '/admin/audit',
  '/admin/audit?tab=sensitive',
  '/admin/config',
  '/admin/retention',
  '/admin/network',
  '/admin/account',
  '/admin/notifications',
];

test.describe('Admin workspace smoke', () => {
  test.describe.configure({ mode: 'serial' });
  let ctx: BrowserContext;
  let page: Page;
  // one OTP login per project; every page check reuses the session cookie
  test.beforeAll(async ({ browser }, info) => {
    ctx = await browser.newContext({ viewport: info.project.use.viewport ?? { width: 1280, height: 900 }, baseURL: info.project.use.baseURL });
    page = await ctx.newPage();
    await login(page, ADMIN);
  });
  test.afterAll(async () => ctx.close());

  for (const path of PAGES) {
    test(`renders ${path}`, async () => {
      await page.goto(path);
      await expect(page.locator('h1').first()).toBeVisible();
      await assertHealthyPage(page);
    });
  }

  test('F-807: executive dashboard URL lands on the Business overview', async () => {
    await page.goto('/admin/dashboards');
    await expect(page).toHaveURL(/\/admin$/);
    // the home's h1 names the page (no greeting); the top bar names the section › page (from md up)
    await expect(page.getByRole('heading', { level: 1, name: 'Business overview' })).toBeVisible();
    if ((page.viewportSize()?.width ?? 0) >= 768) await expect(page.getByRole('banner').getByText('Business overview')).toBeVisible();
    await expect(page.getByRole('complementary', { name: 'Today' })).toBeVisible();
    await expect(page.getByText('Recent leads')).toBeVisible();
    await expect(page.getByText('Calling performance')).toBeVisible();
    await expect(page.getByText('Records held')).toHaveCount(0);
    // opens on the last 30 days; another period is one click
    const periods = page.getByRole('navigation', { name: 'Period' });
    await expect(periods.getByRole('link', { name: 'Last 30 days' })).toHaveAttribute('aria-current', 'page');
    await periods.getByRole('link', { name: 'This week' }).click();
    await expect(page).toHaveURL(/\/admin\?period=week$/);
    await expect(periods.getByRole('link', { name: 'This week' })).toHaveAttribute('aria-current', 'page');
    // every business figure appears once
    const figures = page.getByRole('region', { name: 'Leads and calls' });
    for (const label of ['Leads created', 'Bank approved', 'Cards activated', 'Calls connected']) await expect(figures.getByText(label, { exact: true })).toHaveCount(1);
  });

  test('F-807/F-817: the left sidebar lists every page once; labels and sections by default, icons only when collapsed', async () => {
    test.skip((page.viewportSize()?.width ?? 0) < 768, 'desktop sidebar');
    await page.goto('/admin');
    const nav = page.getByRole('navigation', { name: 'Admin navigation' });
    const hrefs = await nav.getByRole('link').evaluateAll((els) => els.map((e) => e.getAttribute('href')));
    expect(hrefs.length).toBeGreaterThan(15); // bank coverage + rate-based payout pages removed
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(hrefs).not.toContain('/admin/dashboards');
    expect(hrefs).not.toContain('/admin/account');
    // F-821: labels and sections show by default
    for (const group of ['Overview', 'Sales', 'Calling', 'People', 'Products', 'Payouts', 'Reports', 'Settings'])
      await expect(nav.getByText(group, { exact: true })).toBeVisible();
    await expect(nav.getByText('Caller performance', { exact: true })).toBeVisible();
    // collapsed: icon links still carry their page name
    await page.getByRole('button', { name: 'Collapse navigation' }).click();
    await expect(nav.getByRole('link', { name: 'Calling records' })).toBeVisible();
    await expect(nav.getByText('Caller performance', { exact: true })).toBeHidden();
    // the choice is remembered across navigations, then put back
    await page.reload();
    await expect(page.getByRole('button', { name: 'Expand navigation' })).toBeVisible();
    await page.getByRole('button', { name: 'Expand navigation' }).click();
    await expect(page.getByRole('button', { name: 'Collapse navigation' })).toBeVisible();
  });

  test('F-817: theme toggle switches to dark, survives a reload, and System follows the OS', async () => {
    test.skip((page.viewportSize()?.width ?? 0) < 768, 'account-menu theme toggle (phones use the menu drawer)');
    await page.goto('/admin');
    const html = page.locator('html');
    const openMenu = () => page.locator('summary[aria-label="Account menu"]').click(); // F-821: the toggle lives in the account menu
    await openMenu();
    await page.getByRole('radio', { name: 'Dark' }).first().click();
    await expect(html).toHaveClass(/\bdark\b/);
    await page.reload();
    await expect(html).toHaveClass(/\bdark\b/);
    await openMenu();
    await expect(page.getByRole('radio', { name: 'Dark' }).first()).toHaveAttribute('aria-checked', 'true');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.getByRole('radio', { name: 'System' }).first().click();
    await expect(html).not.toHaveClass(/\bdark\b/);
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(html).toHaveClass(/\bdark\b/);
    await page.emulateMedia({ colorScheme: 'light' });
    await page.getByRole('radio', { name: 'Light' }).first().click();
    await expect(html).not.toHaveClass(/\bdark\b/);
  });

  test('F-808: calling records filters by status, upload opens a dialog, old allocation URL lands on caller performance', async () => {
    await ensureTelecaller(ctx.request, ADMIN);
    await page.goto('/admin/calling-list');
    await page.getByRole('button', { name: 'Upload customer list' }).click();
    const upload = page.getByRole('dialog', { name: 'Upload customer list' });
    await expect(upload).toBeVisible();
    await upload.getByRole('button', { name: 'Cancel' }).click();
    await expect(upload).toBeHidden();
    const total = Number((await page.getByLabel('Current status', { exact: true }).locator('option').first().textContent())?.match(/\((\d+)\)/)?.[1]);
    await page.getByLabel('Current status', { exact: true }).selectOption('UNTOUCHED');
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page).toHaveURL(/status=UNTOUCHED/);
    const statuses = await page.locator('td[data-label="Current status"]').allTextContents();
    for (const badge of statuses) expect(badge.trim()).toBe('Not yet called');
    expect(statuses.length).toBeLessThanOrEqual(Math.min(total, 100));
    await page.goto('/admin/calling-list/distribution');
    await expect(page).toHaveURL(/\/admin\/calling-list\/performance$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Caller performance' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Success %' })).toBeVisible();
    await page.locator('td[data-label="Caller"] a').first().click();
    await expect(page).toHaveURL(/\/performance\/telecaller\//);
    await expect(page.getByRole('columnheader', { name: 'Last call' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Recording' })).toBeVisible();
  });

  test('notification drawer opens and closes', async () => {
    await page.goto('/admin');
    await page.getByRole('button', { name: /^Notifications/ }).click();
    const dlg = page.getByRole('dialog', { name: 'Notifications' });
    await expect(dlg).toBeVisible();
    await dlg.getByRole('button', { name: 'Close notifications' }).click();
    await expect(dlg).toBeHidden();
  });

  test('authorisation: a signed-out visitor is sent to login', async ({ browser }) => {
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    await p.goto('/admin/audit');
    await expect(p).toHaveURL(/\/login/);
    await ctx.close();
  });
});
