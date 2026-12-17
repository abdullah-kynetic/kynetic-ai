import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures';

// SPEC-2-08 section 10 "Your Google review link" card. Only the refusal path runs here, so the
// seeded tenant's link never changes under other tests; saving is covered by integration tests.
test('SPEC-2-08-A1 the review link card refuses a link that is not a Google review link', async ({
  authenticatedPage: page
}) => {
  await page.goto('/dashboard/reviews');
  const card = page.getByRole('region', { name: 'Your Google review link' });
  await expect(card).toBeVisible();
  await card.getByLabel('Google review link').fill('https://example.com/review');
  await card.getByRole('button', { name: 'Save link' }).click();
  await expect(card.getByRole('alert')).toHaveText("That doesn't look like a Google review link.");
  // Scan once the save has settled (the button is enabled again), so no half-faded state is scanned.
  await expect(card.getByLabel('Google review link')).toBeEnabled();
  const serious = (
    await new AxeBuilder({ page }).include('section[aria-labelledby="review-link-title"]').analyze()
  ).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  // The message names each failing element, so a red run says what to fix.
  const detail = serious.flatMap((v) =>
    v.nodes.map((n) => `${v.id} ${n.target.join(' ')}: ${n.failureSummary}`)
  );
  expect(
    serious.map((v) => v.id),
    detail.join('\n')
  ).toEqual([]);
});
