import { AxeBuilder } from '@axe-core/playwright';
import { test, expect } from './fixtures';

// SPEC-PR-05-A8 (axe at 390 and 1280 px) and SPEC-PR-05-A9 (keyboard path). Synthetic data only.
test('SPEC-PR-05-A8 A9 catalog pricing screen: axe at 390 and 1280, keyboard only', async ({
  adminPage,
  authenticatedPage,
  vaPage
}) => {
  test.setTimeout(120_000);
  await adminPage.goto('/admin/agency');
  const setup = adminPage.getByRole('button', {
    name: 'Create synthetic agency workspace'
  });
  if (await setup.isVisible()) await setup.click();
  await adminPage.getByLabel('Name', { exact: true }).fill('Synthetic Catalog Lead');
  await adminPage
    .getByLabel('Synthetic email', { exact: true })
    .fill('catalog-browser@example.test');
  await adminPage.getByLabel('Lead source', { exact: true }).selectOption('inbound:form');
  await adminPage.getByRole('button', { name: 'Add lead', exact: true }).click();
  await expect(adminPage.getByText('catalog-browser@example.test', { exact: false })).toBeVisible();
  await adminPage.goto('/admin/agency/proposals');
  await adminPage
    .getByLabel('Agency deal', { exact: true })
    .selectOption({ label: 'Synthetic Catalog Lead' });
  await adminPage.getByRole('button', { name: 'Open or create draft' }).click();
  await expect(adminPage.getByRole('heading', { name: 'Edit proposal draft' })).toBeVisible();
  // Audit numbers first: prices come from them.
  await adminPage.getByRole('link', { name: 'Price the systems' }).click();
  await expect(adminPage.getByRole('heading', { name: 'Price the systems' })).toBeVisible();
  await expect(adminPage.getByText('Save the audit numbers for this deal first')).toBeVisible();
  const pricingUrl = adminPage.url();
  await adminPage.getByRole('link', { name: 'Audit numbers' }).click();
  const fields: [string, string][] = [
    ['New inbound leads per month', '30'],
    ['Leads that become jobs (%)', '25'],
    ['Missed inbound calls per month', '12'],
    ['Quotes sent per month', '10'],
    ['Quotes that become jobs (%)', '35'],
    ['Contactable past leads and customers', '800'],
    ['Average job revenue ($)', '25000'],
    ['Number of locations', '1']
  ];
  for (const [label, value] of fields)
    await adminPage.getByLabel(label, { exact: true }).fill(value);
  await adminPage.getByRole('button', { name: /save/i }).first().click();
  await expect(adminPage.getByRole('status').filter({ hasText: 'Saved as version' })).toBeVisible();
  await adminPage.goto(pricingUrl);

  // Keyboard path: tab to the first system, tick it with Space, tick reactivation, submit with Enter.
  await adminPage.getByLabel(/^Quote follow-up/).focus();
  await adminPage.keyboard.press('Space');
  await adminPage.getByLabel(/^Reactivation/).focus();
  await adminPage.keyboard.press('Space');
  await adminPage.getByRole('button', { name: 'Show prices' }).focus();
  await adminPage.keyboard.press('Enter');
  await expect(adminPage.getByRole('heading', { name: 'Prices for this proposal' })).toBeVisible();
  await expect(
    adminPage.getByRole('alert').filter({ hasText: 'needs documented consent' })
  ).toBeVisible();
  await expect(adminPage.getByText('Estimates only, based on your audit numbers')).toBeVisible();
  await expect(adminPage.getByText('The first half of setup is non-refundable.')).toBeVisible();

  for (const width of [390, 1280]) {
    await adminPage.setViewportSize({ width, height: 900 });
    expect(
      (
        await new AxeBuilder({ page: adminPage })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
          .analyze()
      ).violations
    ).toEqual([]);
  }
});
