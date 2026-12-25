import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures';
import {
  E2E_DEMO_ENDED_SLUG,
  E2E_DEMO_ROOM_SLUG,
  E2E_DEMO_SLUG,
  E2E_DEMO_TOKEN
} from './demo-generator-links';

const key = (slug: string) => `/demo/${slug}-${E2E_DEMO_TOKEN}`;

test.describe('demo share page', () => {
  test('shows the demo with the exact brand line, banner and button, with no login', async ({
    page
  }) => {
    const res = await page.goto(key(E2E_DEMO_SLUG));
    expect(res?.status()).toBe(200);
    await expect(
      page.getByRole('status').filter({ hasText: 'Sample data. Demo only. Sending is off.' })
    ).toBeVisible();
    await expect(page.getByText('Kynetic Remodel, by Kynetic AI').first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'See your free custom project' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'No estimate goes quiet' })).toBeVisible();
    await expect(
      page.getByText(
        'Estimates only, based on your audit numbers and industry benchmarks. Not a guarantee. Results vary.'
      )
    ).toBeVisible();
    await expect(page.getByText('Dollar estimate: not confirmed')).toBeVisible();
    await expect(page.getByText('Not sent').first()).toBeVisible();
    // only the main problem module: the second problem (reactivation) has no module here
    await expect(page.getByText('Past customers hear from you again')).toHaveCount(0);
    await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', /noindex/);
  });
  test('works at 390 px wide with no sideways scroll, and passes the accessibility scan', async ({
    page
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(key(E2E_DEMO_ROOM_SLUG));
    await expect(page.getByText('Sample image').first()).toBeVisible();
    await expect(page.getByText('Your current site')).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(
      results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    ).toEqual([]);
  });
  test('an ended link, a wrong token and an unknown slug show only "This demo has ended" or not found', async ({
    page
  }) => {
    await page.goto(key(E2E_DEMO_ENDED_SLUG));
    await expect(page.getByRole('heading', { name: 'This demo has ended' })).toBeVisible();
    expect((await page.goto(`/demo/${E2E_DEMO_SLUG}-${'f'.repeat(32)}`))?.status()).toBe(404);
    expect((await page.goto(`/demo/nothing-here-${E2E_DEMO_TOKEN}`))?.status()).toBe(404);
  });
});

test.describe('demo generator admin', () => {
  test('is for Kynetic staff only, and shows the form, the import and the demos', async ({
    adminPage,
    authenticatedPage
  }) => {
    await adminPage.goto('/admin/demo-generator');
    await expect(adminPage.getByRole('heading', { name: 'Demo generator' })).toBeVisible();
    await expect(
      adminPage.getByRole('button', { name: 'Pull brand and queue the build' })
    ).toBeVisible();
    await expect(adminPage.getByRole('button', { name: /Queue this batch/ })).toBeVisible();
    await expect(adminPage.getByRole('link', { name: 'E2E Northstar Kitchen' })).toBeVisible();
    const res = await authenticatedPage.goto('/admin/demo-generator');
    expect(res?.status()).not.toBe(200);
  });
  test('a demo page shows the link, views, Loom script and checklist', async ({ adminPage }) => {
    await adminPage.goto('/admin/demo-generator');
    await adminPage.getByRole('link', { name: 'E2E Northstar Kitchen' }).click();
    await expect(adminPage.getByText(`/demo/${E2E_DEMO_SLUG}-${E2E_DEMO_TOKEN}`)).toBeVisible();
    await expect(adminPage.getByText('Loom checklist')).toBeVisible();
    await expect(adminPage.getByRole('button', { name: 'Revoke link' })).toBeVisible();
  });
});

test('worker endpoints answer 401 without the token', async ({ request }) => {
  const res = await request.post('/api/demo-worker/claim', { data: { worker: 'x' } });
  expect(res.status()).toBe(401);
});
