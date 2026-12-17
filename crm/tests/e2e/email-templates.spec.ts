import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { waitForStreamedContent } from './streaming';

// SPEC-6-05 section 9: the template list and the block editor. Tenant A has email marketing on and
// the shared fixture gives it "Seed template" (a marketing template holding only its footer).
// Nothing is saved here, so the seeded template never changes.

const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];
const calm = '*, *::before, *::after { transition: none !important; animation: none !important; }';

// The preview is a sandboxed iframe with scripts off, so axe cannot run inside it; scanning the
// page with it in place stalls. The page is scanned without the frame, and the email it shows is
// scanned on its own page (scanPreview), so both the editor and the preview are checked.
const PREVIEW = 'iframe[title="Email preview"]';

async function scan(page: Page, where: string): Promise<string[]> {
  await page.addStyleTag({ content: calm });
  const found: string[] = [];
  for (const [name, size] of [
    ['1280', { width: 1280, height: 900 }],
    ['390', { width: 390, height: 844 }]
  ] as const) {
    await page.setViewportSize(size);
    const results = await new AxeBuilder({ page }).withTags(axeTags).exclude(PREVIEW).analyze();
    for (const v of results.violations) found.push(`${name} ${where}: ${v.id} (${v.impact})`);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    if (name === '390' && overflow > 0) found.push(`${name} ${where}: sideways scroll`);
  }
  return found;
}

const summary = (page: Page, text: string) => page.locator('summary', { hasText: text });

async function scanPreview(page: Page, where: string): Promise<string[]> {
  const html = await page.locator(PREVIEW).getAttribute('srcdoc');
  if (!html) return [`${where}: no preview drawn`];
  const email = await page.context().newPage();
  try {
    await email.setContent(html);
    const results = await new AxeBuilder({ page: email }).withTags(axeTags).analyze();
    return results.violations.map((v) => `${where}: ${v.id} (${v.impact})`);
  } finally {
    await email.close();
  }
}

/** Presses Tab until the element has focus, as a keyboard user would reach it. */
async function tabTo(page: Page, target: ReturnType<Page['locator']>, limit = 200) {
  for (let i = 0; i < limit; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error('Tab never reached the element');
}

test('SPEC-6-05-A10 the template list, editor and preview pass axe at 1280 and 390 px, and the keyboard alone adds, moves and deletes a block', async ({
  authenticatedPage: page
}) => {
  test.setTimeout(180_000);
  const found: string[] = [];

  await page.goto('/dashboard/email/templates');
  await waitForStreamedContent(page);
  await expect(page.getByRole('heading', { name: 'Email templates', level: 1 })).toBeVisible();
  found.push(...(await scan(page, 'list')));

  await page.setViewportSize({ width: 1280, height: 900 });
  const href = await page
    .getByRole('link', { name: /Seed template/ })
    .first()
    .getAttribute('href');
  expect(href).toBeTruthy();

  await page.goto(href!);
  await waitForStreamedContent(page);
  const blocks = page.getByRole('list', { name: 'Email blocks' });
  await expect(blocks.locator(':scope > li')).toHaveCount(1);
  await expect(summary(page, 'Block 1: Footer')).toBeVisible();
  // The footer of a marketing template carries the unsubscribe link and cannot be deleted.
  await expect(page.getByRole('button', { name: 'Delete, block 1' })).toBeDisabled();

  // Add a heading with the keyboard: reach the block type list, pick Heading, press Add block.
  const type = page.getByLabel('Block type');
  await tabTo(page, type);
  // Text is picked by default; Heading is the one option above it.
  await page.keyboard.press('ArrowUp');
  await expect(type).toHaveValue('heading');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Add block' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(blocks.locator(':scope > li')).toHaveCount(2);
  // New content goes above the footer, and focus moves to it.
  await expect(summary(page, 'Block 1: Heading')).toBeFocused();
  await expect(summary(page, 'Block 2: Footer')).toBeVisible();

  // Move the heading below the footer and back, by keyboard.
  await tabTo(page, page.getByRole('button', { name: 'Move down, block 1' }));
  await page.keyboard.press('Enter');
  await expect(summary(page, 'Block 2: Heading')).toBeFocused();
  await expect(summary(page, 'Block 1: Footer')).toBeVisible();
  await tabTo(page, page.getByRole('button', { name: 'Move up, block 2' }));
  await page.keyboard.press('Space');
  await expect(summary(page, 'Block 1: Heading')).toBeFocused();

  await expect(page.getByText('Unsaved changes')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send test to me' })).toBeDisabled();
  await expect(page.getByTitle('Email preview')).toBeVisible();
  found.push(...(await scan(page, 'editor')));
  found.push(...(await scanPreview(page, 'desktop light preview')));

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: 'Phone', exact: true }).click();
  await page.getByRole('button', { name: 'Dark', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Dark', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  // Wait for the debounced preview to redraw in dark before reading it.
  await expect(page.locator(PREVIEW)).toHaveAttribute('srcdoc', /invert\(1\)/);
  found.push(...(await scan(page, 'editor, phone dark preview')));
  found.push(...(await scanPreview(page, 'phone dark preview')));

  // Delete the heading by keyboard; only the footer is left, as seeded.
  await page.setViewportSize({ width: 1280, height: 900 });
  await tabTo(page, page.getByRole('button', { name: 'Delete, block 1' }));
  await page.keyboard.press('Enter');
  await expect(blocks.locator(':scope > li')).toHaveCount(1);
  await expect(summary(page, 'Block 1: Footer')).toBeFocused();
  await expect(page.getByText('Unsaved changes')).toHaveCount(0);

  expect(found).toEqual([]);
});
