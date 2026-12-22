import { expect, test } from '@playwright/test';

/** Needs the component gallery (`KBS_DEV_GALLERY=1` on the web server). */
test('figures stay inside their card, whatever the amount', async ({ page }) => {
  await page.goto('/dev/components');
  const figures = page.getByTestId('narrow-figures').locator('[data-skeleton="text"]').filter({ hasText: /^(₹[\d,.]+|2)$/ });
  await expect(figures).toHaveCount(4);
  const measured = await figures.evaluateAll((els) =>
    els.map((el) => {
      const text = document.createRange();
      text.selectNodeContents(el);
      const tile = el.closest('[title], .bg-card')!;
      const style = getComputedStyle(tile);
      const t = text.getBoundingClientRect();
      return {
        value: el.textContent,
        over: t.right - (tile.getBoundingClientRect().right - parseFloat(style.paddingRight)),
        lines: text.getClientRects().length,
        size: parseFloat(getComputedStyle(el).fontSize),
      };
    }),
  );
  for (const m of measured) {
    expect(m.over, `${m.value} passes the card's padding`).toBeLessThanOrEqual(0.5);
    expect(m.lines, `${m.value} stays on one line`).toBe(1);
  }
  expect(measured[0]!.size).toBe(24); // a short figure keeps its full size
  // a bar's label shortens; its number and bar stay inside
  const bars = page.getByTestId('narrow-figures').locator('ul').last();
  expect(await bars.evaluate((ul) => ul.querySelector('li')!.getBoundingClientRect().right - ul.parentElement!.getBoundingClientRect().right)).toBeLessThanOrEqual(0);
  await expect(bars.getByText('12,34,567')).toBeVisible();
});
