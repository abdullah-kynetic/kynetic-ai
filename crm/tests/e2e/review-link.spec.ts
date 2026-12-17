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
  // Scan once the save has settled: the field and button are enabled again and their 150 ms colour
  // transitions back from the disabled greys have finished, so no half-faded state is scanned.
  await expect(card.getByLabel('Google review link')).toBeEnabled();
  await expect(card.getByRole('button', { name: 'Save link' })).toBeEnabled();
  await page.waitForFunction(() => {
    const section = document.querySelector('section[aria-labelledby="review-link-title"]');
    return document.getAnimations().every((a) => {
      const target = (a.effect as KeyframeEffect | null)?.target;
      return a.playState !== 'running' || !target || !section?.contains(target);
    });
  });
  const serious = (
    await new AxeBuilder({ page }).include('section[aria-labelledby="review-link-title"]').analyze()
  ).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(serious.map((v) => v.id)).toEqual([]);
});
