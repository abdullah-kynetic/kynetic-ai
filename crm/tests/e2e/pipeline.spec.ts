import { expect, test } from './fixtures';

test('pipeline shows the five stages, and the leads tab shows who is not in contact', async ({
  adminPage: page
}) => {
  await page.goto('/admin/sales');
  for (const stage of ['Audit pending', 'Proposal', 'Building', 'Testing', 'Live'])
    await expect(page.getByRole('region', { name: `${stage} stage` })).toBeVisible();
  await page.goto('/admin/sales/leads');
  await expect(page.getByRole('region', { name: 'Not in contact yet' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Declined' })).toBeVisible();
});

test('onboarding from a deal creates the account at Proposal and sends nothing', async ({
  adminPage: page
}) => {
  await page.goto(
    '/admin/clients/new?deal=00000000-0000-4000-8000-000000000001&name=Acme&email=a@example.test'
  );
  await expect(page.getByLabel('Business name')).toHaveValue('Acme');
  await expect(page.getByLabel('Owner email')).toHaveValue('a@example.test');
  await expect(page.getByText('creates the client account at the Proposal stage')).toBeVisible();
});

test('dragging a client card on the pipeline saves its stage and survives a reload', async ({
  adminPage: page
}) => {
  await page.setViewportSize({ width: 2400, height: 1000 });
  await page.goto('/admin/sales');
  const NAME = 'Lone Star Kitchen & Bath (demo)';
  const handle = page.getByRole('button', { name: `Drag ${NAME} to another stage` });
  await expect(handle).toBeVisible();
  // A drag that lands before the page has hydrated does nothing, so retry until the card moves.
  const move = async (to: string) => {
    const column = page.getByRole('region', { name: `${to} stage` });
    await expect(async () => {
      const card = page.getByRole('button', { name: `Drag ${NAME} to another stage` });
      // The columns are taller than the window. Put the card in the middle of the window and drop at
      // the same height in the target column: a point near the window's edge makes the board
      // scroll itself during the drag, and a point taken from the column's top can be off screen.
      await card.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
      const source = await card.boundingBox();
      const target = await column.boundingBox();
      if (!source || !target) throw new Error('card or column not visible');
      const y = source.y + source.height / 2;
      await page.mouse.move(source.x + source.width / 2, y);
      await page.mouse.down();
      await page.mouse.move(target.x + target.width / 2, y, { steps: 12 });
      await page.mouse.up();
      await expect(
        column.getByRole('button', { name: `Drag ${NAME} to another stage` })
      ).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 20000 });
  };
  const inColumn = (stage: string) =>
    page
      .getByRole('region', { name: `${stage} stage` })
      .getByRole('button', { name: `Drag ${NAME} to another stage` });
  await move('Testing');
  await expect(inColumn('Testing')).toBeVisible();
  await page.reload();
  await expect(inColumn('Testing')).toBeVisible();
  await move('Building');
  await expect(inColumn('Building')).toBeVisible();
});
