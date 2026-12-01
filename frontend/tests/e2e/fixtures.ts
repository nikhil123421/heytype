import { test as base, expect } from '@playwright/test';
import { ThirdPartyLog } from './helpers';

/** Per-test base URL from the launcher plus an auto-attached third-party request log. */
export const test = base.extend<{ thirdParty: ThirdPartyLog }>({
  baseURL: async ({}, use) => {
    const url = process.env.E2E_APP_URL;
    if (!url) throw new Error('E2E_APP_URL is not set; global setup did not run');
    await use(url);
  },
  thirdParty: async ({ context }, use) => {
    const log = new ThirdPartyLog();
    log.attach(context);
    await use(log);
  },
});

export { expect };
