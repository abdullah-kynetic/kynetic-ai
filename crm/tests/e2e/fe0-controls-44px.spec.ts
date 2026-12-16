import { test, expect } from './fixtures';

// FE-0: shared controls have a 44px minimum height (SPEC-FE0-A1 buttons, A2 inputs and selects,
// A3 nothing widens the page at 390px). 44px is stricter than WCAG 2.2 AA (24px) on purpose.
const pages = ['/admin/users', '/admin/sales/leads'];
const sizes = [
  ['desktop', { width: 1440, height: 1000 }],
  ['390 px', { width: 390, height: 844 }]
] as const;

for (const [label, viewport] of sizes) {
  test(`shared controls are at least 44px tall on ${label}`, async ({ adminPage }) => {
    await adminPage.setViewportSize(viewport);
    for (const path of pages) {
      await adminPage.goto(path);
      await expect(adminPage.getByRole('heading', { level: 1 })).toBeVisible();
      const short = await adminPage.evaluate(() =>
        [
          ...document.querySelectorAll<HTMLElement>(
            '[data-slot="button"], [data-slot="input"], [data-slot="select-trigger"]'
          )
        ]
          .filter((el) => el.offsetParent !== null && el.getBoundingClientRect().height > 0)
          .filter((el) => el.getBoundingClientRect().height < 43.5)
          .map((el) => `${el.dataset.slot} ${el.textContent?.trim().slice(0, 30) ?? ''}`)
      );
      expect(short, `${path} controls under 44px`).toEqual([]);
      expect(
        await adminPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        `${path} overflow`
      ).toBe(true);
    }
  });
}
