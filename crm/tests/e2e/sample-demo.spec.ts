import { expect, test } from './fixtures';

// Sample remodeler demo (Demo-Spec A6 to A8, A10 to A12). Every check runs at a phone and a desktop width.
const WIDTHS = [
  { name: '390 px', width: 390, height: 844 },
  { name: '1280 px', width: 1280, height: 900 }
];
const PAGES = [
  '/dashboard',
  '/dashboard/messages?view=log',
  '/dashboard/reviews',
  '/dashboard/demo/lead',
  '/dashboard/demo/followups',
  '/dashboard/demo/reactivation',
  '/dashboard/demo/estimate'
];

// The checks share one seeded tenant and some of them change it (Stop, simulate a lead), so they run in order.
test.describe('sample remodeler demo', () => {
  test.describe.configure({ mode: 'serial' });

  for (const size of WIDTHS) {
    test.describe(`sample demo at ${size.name}`, () => {
      test.use({ viewport: { width: size.width, height: size.height } });

      test(`SPEC-DEMO-A6 the banner shows on every page at ${size.name}`, async ({
        samplePage
      }) => {
        for (const path of PAGES) {
          await samplePage.goto(path);
          const banner = samplePage.getByTestId('demo-banner');
          await expect(banner, path).toBeVisible();
          await expect(banner, path).toHaveText('Sample data. Demo only. Sending is off.');
          // It wraps instead of running off the screen.
          const box = (await banner.boundingBox())!;
          expect(box.x, path).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width, path).toBeLessThanOrEqual(size.width + 1);
        }
      });

      test(`SPEC-DEMO-A8 the guarantee card does not render at ${size.name}`, async ({
        samplePage
      }) => {
        await samplePage.goto('/dashboard');
        await expect(samplePage.getByTestId('demo-banner')).toBeVisible();
        await expect(samplePage.getByTestId('guarantee-card')).toHaveCount(0);
        await expect(samplePage.getByText('Booking guarantee')).toHaveCount(0);
      });

      test(`SPEC-DEMO-A7 every drafted message and review request reads Not sent at ${size.name}`, async ({
        samplePage
      }) => {
        await samplePage.goto('/dashboard/messages?view=log');
        const rows = samplePage.locator('tbody tr');
        await expect(rows.first()).toBeVisible();
        // 24 drafted lead replies and 9 drafted missed-call texts. Waits until the table has settled.
        await expect(rows).toHaveCount(33);
        const n = 33;
        for (let i = 0; i < n; i++)
          await expect(rows.nth(i).getByTestId('not-sent-badge')).toHaveText('Not sent');
        await expect(
          samplePage.locator('tbody').getByText('Delivered', { exact: true })
        ).toHaveCount(0);

        await samplePage.goto('/dashboard/reviews');
        const reviewRows = samplePage
          .locator('tbody tr')
          .filter({ has: samplePage.getByTestId('not-sent-badge') });
        await expect(reviewRows.first()).toBeVisible();
      });

      test(`SPEC-DEMO-A10 the follow-up view lists steps, and Stop works at ${size.name}`, async ({
        samplePage
      }) => {
        await samplePage.goto('/dashboard/demo/followups');
        const runs = samplePage.getByTestId('follow-up-run');
        await expect(runs).toHaveCount(6);
        const dana = runs.filter({ hasText: 'Dana R.' });
        await expect(dana.getByText('Sent', { exact: true })).toHaveCount(1);
        await expect(dana.getByText('Next', { exact: true })).toHaveCount(1);
        await expect(dana.getByText('Pending', { exact: true })).toHaveCount(3);
        await expect(dana.getByTestId('not-sent-badge')).toHaveCount(5);
        await expect(runs.filter({ hasText: 'Kevin L.' })).toContainText('the homeowner replied');
        await expect(
          runs.filter({ hasText: 'Kevin L.' }).getByRole('button', { name: 'Stop' })
        ).toHaveCount(0);
        // Stop one run that is not used elsewhere, then it reads stopped and has no Stop button.
        const target = runs
          .filter({ hasText: size.width === 390 ? 'Following up' : 'Following up' })
          .last();
        const name = (await target.locator('p').first().innerText()).split(' ·')[0]!;
        await target.getByRole('button', { name: 'Stop' }).click();
        const after = samplePage.getByTestId('follow-up-run').filter({ hasText: name });
        await expect(after).toContainText('Stopped by you');
        await expect(after.getByRole('button', { name: 'Stop' })).toHaveCount(0);
      });

      test(`SPEC-DEMO-A11 the Launch button is disabled at ${size.name}`, async ({
        samplePage
      }) => {
        await samplePage.goto('/dashboard/demo/reactivation');
        await expect(samplePage.getByRole('button', { name: 'Launch' })).toBeDisabled();
        await expect(samplePage.getByTestId('reactivation-message')).toContainText(
          'Reply STOP to opt out.'
        );
        await expect(samplePage.getByText('800', { exact: true }).first()).toBeVisible();
      });

      test(`SPEC-DEMO-A12 the estimate line sits directly under the numbers at ${size.name}`, async ({
        samplePage
      }) => {
        await samplePage.goto('/dashboard/demo/estimate');
        const numbers = samplePage.getByTestId('estimate-numbers');
        await expect(numbers).toContainText('About 6 jobs, about $150,000');
        const line = samplePage.getByTestId('estimate-disclaimer');
        await expect(line).toHaveText(
          'Estimates only, based on your audit numbers and industry benchmarks. Not a guarantee. Results vary.'
        );
        const [n, d] = [await numbers.locator('p').first().boundingBox(), await line.boundingBox()];
        expect(d!.y).toBeGreaterThan(n!.y + n!.height - 1);
        expect(d!.y - (n!.y + n!.height)).toBeLessThan(40);
        const [fn, fd] = await Promise.all([
          numbers
            .locator('p')
            .first()
            .evaluate((e) => getComputedStyle(e).fontSize),
          line.evaluate((e) => getComputedStyle(e).fontSize)
        ]);
        expect(fd).toBe(fn);
      });

      test(`SPEC-DEMO-A2 demo screens are a 404 for any other client at ${size.name}`, async ({
        authenticatedPage
      }) => {
        await authenticatedPage.goto('/dashboard/demo/followups');
        // Next streams a not-found page with a 200 once the layout has started, so check the content.
        await expect(authenticatedPage.getByText(/This page is missing/i).first()).toBeVisible();
        await expect(authenticatedPage.getByTestId('follow-up-run')).toHaveCount(0);
        await expect(authenticatedPage.getByRole('button', { name: 'Stop' })).toHaveCount(0);
        await expect(authenticatedPage.getByTestId('demo-banner')).toHaveCount(0);
      });
    });
  }

  test('SPEC-DEMO-A4 simulating a form lead drafts a reply and sends nothing', async ({
    samplePage
  }) => {
    await samplePage.goto('/dashboard/demo/lead');
    await samplePage.getByRole('button', { name: 'Simulate a form lead' }).click();
    const drafted = samplePage.getByTestId('drafted-reply');
    await expect(drafted).toBeVisible();
    await expect(drafted.getByTestId('not-sent-badge')).toBeVisible();
    await expect(drafted).toContainText('Not sent: sending is off');
    await expect(drafted).toContainText('free design consultation');
  });
});
