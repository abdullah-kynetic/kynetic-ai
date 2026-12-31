import { test as base, expect, type Page } from '@playwright/test';
import { join } from 'node:path';

const storageState = join('/tmp', 'kynetic-crm-e2e-owner.json');
const adminStorageState = join('/tmp', 'kynetic-crm-e2e-admin.json');
const vaStorageState = join('/tmp', 'kynetic-crm-e2e-va.json');
const enrolStorageState = join('/tmp', 'kynetic-crm-e2e-enrol.json');
const shopStorageState = join('/tmp', 'kynetic-crm-e2e-shop.json');
const emptyShopStorageState = join('/tmp', 'kynetic-crm-e2e-shop-empty.json');
const sampleStorageState = join('/tmp', 'kynetic-crm-e2e-sample.json');

export const test = base.extend<{
  authenticatedPage: Page;
  adminPage: Page;
  vaPage: Page;
  enrolPage: Page;
  shopPage: Page;
  emptyShopPage: Page;
  samplePage: Page;
}>({
  authenticatedPage: async ({ browser }, runFixture) => {
    const context = await browser.newContext({ storageState });
    const page = await context.newPage();
    await runFixture(page);
    await context.close();
  },
  adminPage: async ({ browser }, runFixture) => {
    const context = await browser.newContext({ storageState: adminStorageState });
    const page = await context.newPage();
    await runFixture(page);
    await context.close();
  },
  vaPage: async ({ browser }, runFixture) => {
    const context = await browser.newContext({ storageState: vaStorageState });
    const page = await context.newPage();
    await runFixture(page);
    await context.close();
  },
  shopPage: async ({ browser }, runFixture) => {
    const context = await browser.newContext({ storageState: shopStorageState });
    const page = await context.newPage();
    await runFixture(page);
    await context.close();
  },
  emptyShopPage: async ({ browser }, runFixture) => {
    const context = await browser.newContext({ storageState: emptyShopStorageState });
    const page = await context.newPage();
    await runFixture(page);
    await context.close();
  },
  samplePage: async ({ browser }, runFixture) => {
    const context = await browser.newContext({ storageState: sampleStorageState });
    const page = await context.newPage();
    await runFixture(page);
    await context.close();
  },
  enrolPage: async ({ browser }, runFixture) => {
    const context = await browser.newContext({ storageState: enrolStorageState });
    const page = await context.newPage();
    await runFixture(page);
    await context.close();
  }
});

export { expect };
