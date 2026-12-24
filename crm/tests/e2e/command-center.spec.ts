import AxeBuilder from '@axe-core/playwright';
import { test, expect } from './fixtures';

// The Command Center, in a browser. Synthetic data only. The page and agent API exist because the e2e
// server turns COMMAND_CENTER_ENABLED on; production has it off.

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

test('admin sees key numbers that never invent a figure, and a "No data" row says why', async ({
  adminPage
}) => {
  await adminPage.goto('/admin/command-center');
  await expect(adminPage.getByRole('heading', { level: 1, name: 'Command Center' })).toBeVisible();
  const table = adminPage.getByRole('table', {
    name: 'Key numbers for today, this week and this month'
  });
  for (const label of [
    'Leads added',
    'Calls made',
    'Meetings booked',
    'Deals won',
    'Active clients',
    'Retainers billed',
    'Retainers collected'
  ])
    await expect(table.getByRole('rowheader', { name: new RegExp(`^${label}`) })).toBeVisible();
  const collected = table.getByRole('row', { name: /Retainers collected/ });
  await expect(collected.getByText('No data', { exact: true })).toHaveCount(3);
  await expect(collected).toContainText('Invoices carry no paid date');
  // The headings for the three periods.
  for (const name of ['Today', 'This week', 'This month'])
    await expect(table.getByRole('columnheader', { name })).toBeVisible();
});

test('admin adds, edits, reorders, completes and finds a task in history', async ({
  adminPage: page
}) => {
  const a = `Call ${unique()}`;
  const b = `Email ${unique()}`;
  await page.goto('/admin/command-center');
  const today = page.getByRole('region', { name: /^Today/ });

  for (const title of [a, b]) {
    await today.getByRole('button', { name: 'Add task' }).first().click();
    await today.getByLabel('Title').fill(title);
    await today.getByLabel('Priority').selectOption('high');
    await today.getByLabel('Due date').fill('2026-12-30');
    await today.getByLabel('Owner').fill('Scout');
    await today.getByRole('button', { name: 'Add task' }).last().click();
    await expect(today.getByText(title)).toBeVisible();
  }
  const row = today.getByRole('listitem').filter({ hasText: a });
  await expect(row).toContainText('Agent: Scout');
  await expect(row).toContainText('High');
  await expect(row).toContainText('Due Dec 30');

  // Reorder: move the second one up above the first.
  await today.getByRole('button', { name: `Move up: ${b}` }).click();
  const titles = today.locator('.cc-title');
  await expect(titles.filter({ hasText: /^(Call|Email) / }).first()).toHaveText(b);

  // Edit.
  await today.getByRole('button', { name: `Edit: ${a}` }).click();
  await today.getByLabel('Title').fill(`${a} edited`);
  await today.getByLabel('Owner').fill('');
  await today.getByRole('button', { name: 'Save' }).click();
  await expect(today.getByText(`${a} edited`)).toBeVisible();
  await expect(
    today
      .getByRole('listitem')
      .filter({ hasText: `${a} edited` })
      .getByText('Me', { exact: true })
  ).toBeVisible();

  // Complete.
  await today.getByRole('checkbox', { name: `Complete: ${a} edited` }).check();
  await expect(today.getByText(`${a} edited`)).toHaveCount(0);
  await page.getByRole('link', { name: 'History' }).click();
  await expect(
    page
      .getByRole('region', { name: /^Completed/ })
      .getByRole('listitem')
      .filter({ hasText: `${a} edited` })
  ).toBeVisible();
  const log = page.getByRole('region', { name: 'Change log' });
  await expect(log.getByText('completed').first()).toBeVisible();
});

test('admin sets up daily, weekly and monthly repeating tasks', async ({ adminPage: page }) => {
  const daily = `Daily ${unique()}`;
  const weekly = `Weekly ${unique()}`;
  const monthly = `Monthly ${unique()}`;
  await page.goto('/admin/command-center/repeating');
  const panel = page.getByRole('region', { name: /^Repeating tasks/ });

  const open = () => panel.getByRole('button', { name: 'Add repeating task' }).first().click();
  await open();
  await panel.getByLabel('Title').fill(daily);
  await panel.getByRole('button', { name: 'Add repeating task' }).last().click();
  await expect(panel.getByText(daily)).toBeVisible();
  await expect(panel.getByRole('listitem').filter({ hasText: daily })).toContainText('Every day');

  await open();
  await panel.getByLabel('Title').fill(weekly);
  await panel.getByLabel('Repeats').selectOption('weekly');
  // Monday starts ticked. With no weekday the submit stays disabled until one is picked.
  await panel.getByLabel('Mon', { exact: true }).uncheck();
  await expect(panel.getByRole('button', { name: 'Add repeating task' }).last()).toBeDisabled();
  await panel.getByLabel('Mon', { exact: true }).check();
  await panel.getByLabel('Thu', { exact: true }).check();
  await panel.getByRole('button', { name: 'Add repeating task' }).last().click();
  await expect(panel.getByRole('listitem').filter({ hasText: weekly })).toContainText(
    'Every Mon, Thu'
  );

  await open();
  await panel.getByLabel('Title').fill(monthly);
  await panel.getByLabel('Repeats').selectOption('monthly');
  await panel.getByLabel(/Day of the month/).fill('31');
  await panel.getByRole('button', { name: 'Add repeating task' }).last().click();
  await expect(panel.getByRole('listitem').filter({ hasText: monthly })).toContainText(
    'Monthly on day 31'
  );

  // The daily one refilled at once, so it is already in Today with a "Repeats" tag.
  await page.goto('/admin/command-center');
  const row = page
    .getByRole('region', { name: /^Today/ })
    .getByRole('listitem')
    .filter({ hasText: daily });
  await expect(row).toContainText('Repeats');
  await expect(row).not.toContainText('Overdue');
});

test('only the admin can reach it: a VA and a client owner are refused, and the menu entry is admin only', async ({
  adminPage,
  vaPage,
  authenticatedPage
}) => {
  await adminPage.goto('/admin');
  await expect(adminPage.getByRole('link', { name: 'Command Center' }).first()).toBeVisible();
  for (const page of [vaPage, authenticatedPage]) {
    const res = await page.goto('/admin/command-center');
    expect([401, 403]).toContain(res?.status());
    await expect(page.getByRole('heading', { name: 'Command Center' })).toHaveCount(0);
  }
  await vaPage.goto('/admin/help');
  await expect(vaPage.getByRole('link', { name: 'Command Center' })).toHaveCount(0);
});

test('an agent token works over the API, is logged under its name, and stops when revoked', async ({
  adminPage: page,
  request
}) => {
  const agent = `agent-${unique()}`;
  await page.goto('/admin/command-center/agents');
  await page.getByLabel('Agent name').fill(agent);
  await page.getByRole('button', { name: 'Issue token' }).click();
  const token = await page.getByLabel('New agent token').inputValue();
  expect(token).toMatch(/^kcc_[0-9a-f]{16}_[0-9a-f]{64}$/);
  await expect(page.getByRole('listitem').filter({ hasText: agent })).toContainText('Scope: tasks');

  const auth = { Authorization: `Bearer ${token}` };
  expect((await request.get('/api/command-center/tasks')).status()).toBe(401);
  expect(
    (
      await request.get('/api/command-center/tasks', { headers: { Authorization: 'Bearer nope' } })
    ).status()
  ).toBe(401);

  const title = `By agent ${unique()}`;
  const created = await request.post('/api/command-center/tasks', {
    headers: auth,
    data: { title, horizon: 'today', priority: 'urgent', owner: { kind: 'agent', agent } }
  });
  expect(created.status()).toBe(201);
  const id = (await created.json()).data.id as string;
  // Unknown fields are refused, so an agent cannot smuggle anything else in.
  expect(
    (
      await request.post('/api/command-center/tasks', {
        headers: auth,
        data: { title: 'x', tenantId: 'y' }
      })
    ).status()
  ).toBe(400);
  // The token reaches only the task API.
  expect((await request.get('/api/service/contacts', { headers: auth })).status()).toBe(401);
  expect((await request.get('/api/admin/anything', { headers: auth })).status()).not.toBe(200);

  await page.goto('/admin/command-center');
  const row = page
    .getByRole('region', { name: /^Today/ })
    .getByRole('listitem')
    .filter({ hasText: title });
  await expect(row).toContainText('Urgent');

  const done = await request.post(`/api/command-center/tasks/${id}/complete`, { headers: auth });
  expect(done.status()).toBe(200);
  await page.goto('/admin/command-center/history');
  await expect(
    page
      .getByRole('region', { name: /^Completed/ })
      .getByRole('listitem')
      .filter({ hasText: title })
  ).toContainText(agent);
  await expect(
    page.getByRole('region', { name: 'Change log' }).getByText(`Agent: ${agent}`).first()
  ).toBeVisible();

  // Revoke: the very next call is refused.
  await page.goto('/admin/command-center/agents');
  page.once('dialog', (d) => d.accept());
  await page
    .getByRole('listitem')
    .filter({ hasText: agent })
    .getByRole('button', { name: 'Revoke' })
    .click();
  await expect(page.getByRole('listitem').filter({ hasText: agent })).toContainText('Revoked');
  expect((await request.get('/api/command-center/tasks', { headers: auth })).status()).toBe(401);
});

test('the pages pass the accessibility check on a phone', async ({ adminPage: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of [
    '/admin/command-center',
    '/admin/command-center/repeating',
    '/admin/command-center/history',
    '/admin/command-center/agents'
  ]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: 'Command Center' })).toBeVisible();
    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axe.violations, path).toEqual([]);
  }
});
