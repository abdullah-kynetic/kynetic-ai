import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { shell } from '../../src/lib/public-surface/html';
import { formDefinitionSchema } from '../../src/server/forms/definition';
import type { PublicForm } from '../../src/server/forms/public';
import { renderForm, type FormRenderState } from '../../src/server/public-render/form';
import { publicForm } from '../fixtures/public-surfaces';

// SPEC-5-01-A11, SPEC-5-02-A13, SPEC-5-06-A14: the hosted form as the real code renders it, with
// uploads on, in a browser at phone and desktop widths. The page is script-free and posts natively,
// so it is loaded as a document and its post is caught at the action URL.

const ACTION = 'https://portal.example.test/f/example/quote/submit';
const WIDTHS = [
  ['390 px', 390, 844],
  ['1440 px', 1440, 900]
] as const;
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const uploadForm: PublicForm = {
  ...publicForm,
  definition: formDefinitionSchema.parse({
    ...publicForm.definition,
    fields: [
      ...publicForm.definition.fields,
      { key: 'photos', type: 'file', label: 'Photos of the room' },
      { key: 'plan', type: 'file', label: 'Your plan', allowPdf: true, maxFiles: 1 }
    ]
  })
};
const WORDING = publicForm.wordings[0]!.text;

function html(state?: FormRenderState) {
  return shell({
    title: uploadForm.name,
    noindex: true,
    body:
      `<main><h1>${uploadForm.name}</h1>` +
      renderForm(uploadForm, {
        action: ACTION,
        renderToken: '1700000000000.sig',
        pageUrl: 'https://portal.example.test/f/example/quote',
        uploads: true,
        state
      }) +
      `</main>`
  }).html;
}

async function load(page: Page, state?: FormRenderState) {
  await page.setContent(html(state), { waitUntil: 'load' });
}

/** Presses Tab until the element with this id has focus; keyboard only, never a click. */
async function tabTo(page: Page, id: string) {
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    if (await page.evaluate((x) => document.activeElement?.id === x, id)) return;
  }
  throw new Error(`Tab never reached #${id}`);
}

async function seriousViolations(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  return r.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

for (const [label, width, height] of WIDTHS) {
  test.describe(`hosted form at ${label}`, () => {
    test.use({ viewport: { width, height } });

    test(`SPEC-5-01-A11 the form passes axe and can be completed by keyboard only at ${label}`, async ({
      page
    }) => {
      await load(page);
      expect(await seriousViolations(page)).toEqual([]);
      // Nothing scrolls sideways.
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width
      );

      let posted: string | null = null;
      await page.route(ACTION, async (route) => {
        posted = route.request().postDataBuffer()?.toString('latin1') ?? '';
        await route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: '<!doctype html><html lang="en"><title>Sent</title><h1>Thanks</h1></html>'
        });
      });
      await tabTo(page, 'f_name');
      await page.keyboard.type('Dana');
      await tabTo(page, 'f_phone');
      await page.keyboard.type('555 010 0199');
      await tabTo(page, 'c_sms_marketing');
      await page.keyboard.press('Space');
      await expect(page.locator('#c_sms_marketing')).toBeChecked();
      await page.keyboard.press('Tab');
      await expect(page.getByRole('button', { name: 'Send' })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { name: 'Thanks' })).toBeVisible();
      expect(posted).toContain('name="name"');
      expect(posted).toContain('Dana');
      expect(posted).toContain('555 010 0199');
      expect(posted).toContain('name="consent_sms_marketing"');
    });

    test(`SPEC-5-02-A13 consent boxes start unticked with the full wording visible at ${label}`, async ({
      page
    }) => {
      await load(page);
      const box = page.locator('#c_sms_marketing');
      await expect(box).not.toBeChecked();
      const words = page.getByText(WORDING, { exact: true });
      await expect(words).toBeVisible();
      // Every line of the wording shows: nothing is clipped, scrolled away or wider than the screen.
      const clip = await words.evaluate((el) => {
        const r = el.getBoundingClientRect();
        let hidden = false;
        for (let n: Element | null = el; n; n = n.parentElement) {
          const s = getComputedStyle(n);
          if (
            (s.overflow !== 'visible' || s.overflowY !== 'visible') &&
            n.scrollHeight > n.clientHeight + 1
          )
            hidden = true;
        }
        return { left: r.left, right: r.right, hidden };
      });
      expect(clip.hidden).toBe(false);
      expect(clip.left).toBeGreaterThanOrEqual(0);
      expect(clip.right).toBeLessThanOrEqual(width);
      // The label is the wording, so the box is named by it.
      await expect(page.getByRole('checkbox', { name: WORDING })).toBeVisible();
    });

    test(`SPEC-5-06-A14 the file field works by keyboard, states its limits and shows errors at ${label}`, async ({
      page
    }) => {
      await load(page);
      const input = page.locator('#f_photos');
      await expect(input).toHaveAttribute('type', 'file');
      await expect(input).toHaveAttribute('multiple', '');
      await expect(page.locator('#f_plan')).not.toHaveAttribute('multiple', '');
      // The limits are written out and read with the field.
      await expect(page.locator('#f_photos_l')).toContainText('Up to 5 files, 10 MB each');
      await expect(page.locator('#f_photos_l')).toContainText(
        'Do not upload medical or payment documents.'
      );
      await expect(input).toHaveAttribute('aria-describedby', /f_photos_l/);
      await expect(page.locator('form')).toHaveAttribute('enctype', 'multipart/form-data');

      // Keyboard only: Tab reaches the field and Space opens the file picker.
      await tabTo(page, 'f_photos');
      const outline = await input.evaluate((el) => getComputedStyle(el).outlineStyle);
      expect(outline).not.toBe('none');
      const chooser = page.waitForEvent('filechooser');
      await page.keyboard.press('Space');
      const picker = await chooser;
      expect(picker.isMultiple()).toBe(true);
      await picker.setFiles({
        name: 'kitchen.png',
        mimeType: 'image/png',
        buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
      });
      expect(await input.evaluate((el) => (el as HTMLInputElement).files?.length)).toBe(1);
      // The browser's own picker shows the chosen file name; the box still fits the screen.
      const box = await input.boundingBox();
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      expect(box!.height).toBeGreaterThanOrEqual(24);

      // Errors: the summary links to the field, the field says what went wrong, and it is announced.
      await load(page, { errors: { photos: ['file_too_large'] }, values: { name: 'Dana' } });
      const summary = page.getByRole('alert');
      await expect(summary).toContainText('Photos of the room');
      await expect(page.locator('#f_photos_e')).toHaveText(
        'Problem: This file is too large (max 10 MB).'
      );
      await expect(page.locator('#f_photos')).toHaveAttribute('aria-invalid', 'true');
      await expect(page.locator('#f_photos')).toHaveAttribute('aria-describedby', /f_photos_e/);
      expect(await seriousViolations(page)).toEqual([]);
    });
  });
}
