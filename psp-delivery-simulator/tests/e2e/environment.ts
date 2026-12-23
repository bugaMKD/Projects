import { test as base, expect } from '@playwright/test';

const localOrigin = 'http://127.0.0.1:4173';

// Offline foundation: deny every remote HTTP(S) destination, even DEV.
// No APIRequestContext or other direct network client is used in these tests.
export const test = base.extend<{ blockedRequests: string[] }>({
  blockedRequests: [async ({ context }, use) => {
    const blocked: string[] = [];
    await context.route('**/*', async route => {
      const raw = route.request().url();
      let url: URL;
      try { url = new URL(raw); } catch {
        blocked.push('invalid URL');
        await route.abort('blockedbyclient');
        return;
      }
      if (url.origin !== localOrigin || url.username || url.password) {
        blocked.push(url.origin);
        await route.abort('blockedbyclient');
        return;
      }
      // Do not allow automatic redirect hops, even from the local server.
      try {
        const response = await route.fetch({ maxRedirects: 0 });
        if (response.status() >= 300 && response.status() < 400) {
          blocked.push('redirect');
          await route.abort('blockedbyclient');
        } else {
          await route.fulfill({ response });
        }
      } catch {
        await route.abort('failed');
      }
    });
    // Block WebSocket traffic (including Vite HMR) before any page navigation.
    await context.routeWebSocket('**/*', socket => socket.close());
    await use(blocked);
  }, { auto: true }],
});

export { expect };
