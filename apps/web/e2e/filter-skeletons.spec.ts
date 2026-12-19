import { type BrowserContext, expect, type Page, test } from '@playwright/test';

import { ensureTelecaller, login } from './helpers';

const ADMIN = process.env.E2E_ADMIN_MOBILE ?? '9999999999';

/** Every page whose filters, tabs or periods fetch from the server, with a query it accepts. /manager pages open for the Admin too. */
const FILTERED: [page: string, query: string][] = [
  ['/admin', 'period=30d'],
  ['/admin/leads', 'q=asha'],
  ['/admin/users', 'role=MANAGER'],
  ['/admin/calling-list', 'status=UNTOUCHED'],
  ['/admin/calling-list/performance', 'from=2026-01-01'],
  ['/admin/catalogue', 'q=gold'],
  ['/admin/mis', 'q=1'],
  ['/admin/payouts/requests', 'queue=exceptions'],
  ['/admin/payouts/entitlements', 'state=PAID'],
  ['/admin/dashboards/telecallers', 'from=2026-01-01'],
  ['/admin/dashboards/managers', 'from=2026-01-01'],
  ['/admin/dashboards/advisors', 'from=2026-01-01'],
  ['/admin/dashboards/bank-card-mix', 'from=2026-01-01'],
  ['/admin/audit', 'tab=sensitive'],
  ['/admin/network', 'outcome=all'],
  ['/admin/privacy-requests', 'queue=closed'],
  ['/manager/dashboard', 'from=2026-01-01'],
  ['/manager/leads', 'q=asha'],
  ['/manager/advisors', 'from=2026-01-01'],
  ['/manager/calling', 'from=2026-01-01'],
  ['/manager/payouts', 'state=PAID'],
  ['/manager/payouts/requests', 'queue=exceptions'],
];

test.describe('F-827 filters show skeletons until the new results arrive', () => {
  let ctx: BrowserContext;
  let page: Page;
  let release: (() => void) | null = null;
  const main = () => page.locator('#admin-content');

  test.beforeAll(async ({ browser, request }, info) => {
    await ensureTelecaller(request, ADMIN);
    ctx = await browser.newContext({ viewport: info.project.use.viewport ?? { width: 1280, height: 900 }, baseURL: info.project.use.baseURL });
    page = await ctx.newPage();
    await login(page, ADMIN);
    // holds the server's answer to a client navigation until the test has looked at the page
    await page.route(
      (u) => u.searchParams.has('_rsc'),
      async (route) => {
        if (release) await new Promise<void>((r) => { const prev = release!; release = () => { prev(); r(); }; });
        await route.continue().catch(() => undefined);
      },
    );
  });
  test.afterAll(async () => ctx.close());

  for (const [path, query] of FILTERED) {
    test(`${path}?${query}`, async () => {
      release = null;
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      const shown = new URL(page.url()).pathname; // some report paths land on another page
      const before = await main().boundingBox();
      release = () => undefined;
      // the page's own link when it has one (tab, period), else its filter form
      const link = main().locator(`a[href="${shown}?${query}"]`).first();
      const form = main().locator(`form[action="${shown}"]`).first();
      if (await link.count()) await link.evaluate((a: HTMLElement) => a.click());
      else {
        const [name, value] = query.split('=');
        await form.evaluate((f: HTMLFormElement, [n, v]) => {
          const field = f.elements.namedItem(n);
          if (field instanceof HTMLSelectElement) field.value = v;
          else if (field instanceof HTMLInputElement) field.value = v;
          else throw new Error(`no filter "${n}" on this page`);
          f.requestSubmit();
        }, [name, value]);
      }
      await expect(main()).toHaveAttribute('data-results', 'loading');
      await expect(page.getByText('Loading results…')).toBeAttached();
      const bars = await main().evaluate((m) => [...m.querySelectorAll("[data-skeleton], [data-slot='table-body'] [data-slot='table-cell']")].filter((e) => getComputedStyle(e, '::after').content === '""' && e.getBoundingClientRect().width > 0).length);
      expect(bars, 'placeholders on the page').toBeGreaterThan(0);
      // figures that do not depend on the filter may stay: controls, the Today rail, team size, all-time calling records, each caller's load
      const stale = await main().evaluate((m) => {
        const keep = 'form, nav, aside, details, button, .sr-only, [aria-hidden=true], a[href^="/admin/users?role="]';
        const allTime = /^(Team · |Calling performance\d+ records · |\d+ accepted records unassigned|Active records\d)/;
        const isLoad = (e: Element) => e.matches('.bg-muted') && /^[a-z ]+ \d+$/.test(e.textContent ?? '');
        const found: string[] = [];
        const walk = document.createTreeWalker(m, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const el = n.parentElement as Element;
          const text = (n.textContent ?? '').trim();
          if (!/^[₹\d]/.test(text) || el.closest(keep)) continue;
          const around = el.parentElement as Element;
          if (allTime.test((around.textContent ?? '').trim()) || isLoad(around)) continue;
          const s = getComputedStyle(el);
          if (s.visibility === 'visible' && s.color !== 'rgba(0, 0, 0, 0)' && el.getClientRects().length) found.push(`${text} (${el.parentElement?.textContent?.trim().slice(0, 60)})`);
        }
        return found;
      });
      expect(stale, 'old figures still readable').toEqual([]);
      const spilling = await main().evaluate((m) => [...m.querySelectorAll('[data-skeleton]')].filter((e) => e.getBoundingClientRect().right > (e.parentElement as Element).getBoundingClientRect().right + 1).map((e) => e.textContent));
      expect(spilling, 'placeholders wider than their tile').toEqual([]);
      expect((await main().boundingBox())?.height).toBeCloseTo(before?.height ?? 0, -1); // nothing jumps
      (release as () => void)();
      release = null;
      await expect(page).toHaveURL((u) => u.search !== '');
      await expect(main()).not.toHaveAttribute('data-results', 'loading');
    });
  }
});
