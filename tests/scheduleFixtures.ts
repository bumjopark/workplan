import { test as base, expect } from '@playwright/test';
import { loginOwner } from './productHelpers';
export { expect };
export type { Page, APIRequestContext, BrowserContext, Locator } from '@playwright/test';
export const test = base.extend({
  request: async ({ playwright, baseURL }, use) => {
    const client = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { Origin: baseURL! } });
    try {
      await loginOwner(client);
      expect((await client.post('/__test/schedule', { data: {} })).status()).toBe(200);
      await use(client);
    } finally {
      await client.dispose();
    }
  },
  storageState: async ({ request }, use) => {
    await use(await request.storageState());
  },
});
