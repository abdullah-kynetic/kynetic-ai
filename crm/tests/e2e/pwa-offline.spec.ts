import { test as base, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const fieldState = '/tmp/kynetic-crm-e2e-field.json';
const signoutState = '/tmp/kynetic-crm-e2e-field-signout.json';
const test = base;

async function controlled(page: import('@playwright/test').Page) {
  await page.goto('/field');
  await page.evaluate(() => navigator.serviceWorker.ready);
  // The first load is not controlled by the worker; a reload is, so it can save the shell.
  await page.reload();
  await expect(
    page.getByText('Phone ending').first().or(page.getByText('Customer').first())
  ).toBeVisible();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await page.reload();
  await expect(page.locator('main a[href^="/field/"]').first()).toBeVisible();
}

test.describe('PWA offline', () => {
  test.use({ storageState: fieldState });

  test('SPEC-6-07-A2: with the worker active and the network blocked, today schedule loads from the last online read', async ({
    page,
    context
  }) => {
    await controlled(page);
    const visitText = await page.locator('main a[href^="/field/"]').first().innerText();
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('status').filter({ hasText: 'You are offline' })).toBeVisible();
    await expect(page.locator('main a[href^="/field/"]').first()).toBeVisible();
    expect(await page.locator('main a[href^="/field/"]').first().innerText()).toBe(visitText);
    await context.setOffline(false);
  });

  test('SPEC-6-07-A8: the offline bar and install banner pass axe at 390 px with 44 px targets', async ({
    page,
    context
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await controlled(page);
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(page.getByRole('status').filter({ hasText: 'You are offline' })).toBeVisible();
    const results = await new AxeBuilder({ page })
      .exclude('#nprogress')
      .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
      .analyze();
    expect(results.violations, JSON.stringify(results.violations.map((v) => v.id))).toEqual([]);
    const short = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('button, a[href]')]
        .filter((el) => el.offsetParent !== null && el.getBoundingClientRect().height > 0)
        .filter((el) => el.getBoundingClientRect().height < 43.5)
        .map((el) => el.textContent?.trim().slice(0, 30) ?? '')
    );
    expect(short).toEqual([]);
    await context.setOffline(false);
  });
});

test.describe('PWA sign-out', () => {
  test.use({ storageState: signoutState });

  test('SPEC-6-07-A3: signing out purges the saved reads and caches on the phone', async ({
    page
  }) => {
    await controlled(page);
    const before = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open('kynetic-offline');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const n = await new Promise<number>((res) => {
        const r = db.transaction('today').objectStore('today').count();
        r.onsuccess = () => res(r.result);
      });
      db.close();
      return { today: n, caches: (await caches.keys()).length };
    });
    expect(before.today).toBeGreaterThan(0);
    expect(before.caches).toBeGreaterThan(0);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL(/sign-in/);
    const after = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open('kynetic-offline');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const n = await new Promise<number>((res) => {
        const r = db.transaction('today').objectStore('today').count();
        r.onsuccess = () => res(r.result);
      });
      db.close();
      let fieldPages = 0;
      for (const key of await caches.keys()) {
        const cache = await caches.open(key);
        for (const req of await cache.keys())
          if (new URL(req.url).pathname.startsWith('/field')) fieldPages += 1;
      }
      return { today: n, fieldPages };
    });
    expect(after.today).toBe(0);
    // Static build files may be saved again on the sign-in page; no /field page or data may remain.
    expect(after.fieldPages).toBe(0);
  });
});

test.describe('PWA read routes', () => {
  test.use({ storageState: fieldState });
  test('SPEC-6-07-A5: the read routes are no-store and return only the caller visits', async ({
    page
  }) => {
    const request = page.request;
    const res = await request.get('/api/pwa/today');
    expect(res.status()).toBe(200);
    expect(res.headers()['cache-control']).toContain('no-store');
    const json = await res.json();
    expect(JSON.stringify(json)).not.toMatch(/\+1555/);
    const conv = await request.get('/api/pwa/conversations');
    expect(conv.status()).toBe(200);
  });
});

test.describe('PWA admin sessions', () => {
  test.use({ storageState: '/tmp/kynetic-crm-e2e-admin.json' });
  test('SPEC-6-07-A5: a Kynetic staff session (including view-as) gets no client data to cache', async ({
    page
  }) => {
    const res = await page.request.get('/api/pwa/today');
    expect(res.status()).toBe(403);
    expect(res.headers()['cache-control'] ?? '').not.toContain('public');
  });
});
