import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

// SPEC-4-07 section 10 (the client's AI runs) and SPEC-4-09 section 10 (Recipe quality). The shared
// fixture gives tenant A one running quote-draft run with one step. Nothing is submitted here.

const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];
const calm = '*, *::before, *::after { transition: none !important; animation: none !important; }';

async function scan(page: Page, where: string): Promise<string[]> {
  await page.addStyleTag({ content: calm });
  const found: string[] = [];
  for (const [name, size] of [
    ['1280', { width: 1280, height: 900 }],
    ['390', { width: 390, height: 844 }]
  ] as const) {
    await page.setViewportSize(size);
    const results = await new AxeBuilder({ page }).withTags(axeTags).analyze();
    for (const v of results.violations)
      found.push(
        `${name} ${where}: ${v.id} (${v.impact}) ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`
      );
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    if (name === '390' && overflow > 0) found.push(`${name} ${where}: sideways scroll`);
  }
  return found;
}

test('the AI runs list and a running run render with plain labels and no axe violations', async ({
  authenticatedPage: page
}) => {
  test.setTimeout(120_000);
  await page.goto('/dashboard/settings/ai-runs');
  await expect(page.getByRole('heading', { name: 'AI runs', exact: true }).first()).toBeVisible();
  const found = await scan(page, 'list');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('link', { name: 'Draft a quote' }).first().click();
  await expect(
    page.getByRole('heading', { name: 'Draft a quote', exact: true }).first()
  ).toBeVisible();
  await expect(page.getByText('Thought about the next step')).toBeVisible();
  await expect(page.getByText('Still working. New steps show up here on their own.')).toBeVisible();
  found.push(...(await scan(page, 'run')));
  expect(found, found.join('\n')).toEqual([]);
});

test('Recipe quality renders for an admin and is read-only for a VA, with no axe violations', async ({
  adminPage,
  vaPage
}) => {
  test.setTimeout(120_000);
  await adminPage.goto('/admin/settings/recipe-quality');
  await expect(
    adminPage.getByRole('heading', { name: 'Recipe quality', exact: true }).first()
  ).toBeVisible();
  await expect(adminPage.getByRole('region', { name: 'Draft a quote, version 1' })).toBeVisible();
  const found = await scan(adminPage, 'admin');

  await vaPage.goto('/admin/settings/recipe-quality');
  await expect(
    vaPage.getByText('You can look. Only a Kynetic admin can approve or revoke a recipe.')
  ).toBeVisible();
  await expect(vaPage.getByRole('button', { name: /Approve|Revoke/ })).toHaveCount(0);
  found.push(...(await scan(vaPage, 'va')));
  expect(found, found.join('\n')).toEqual([]);
});
