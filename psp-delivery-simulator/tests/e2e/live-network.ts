import type { BrowserContext } from '@playwright/test';
import { assertE2eSupabaseRequestUrl } from '../../src/services/E2eEnvironmentGuard';

export function allowedDestination(raw: string, localOrigin: string, live: boolean): boolean {
  try {
    const url = new URL(raw);
    if (url.username || url.password) return false;
    if (url.origin === localOrigin) return true;
    if (!live) return false;
    assertE2eSupabaseRequestUrl(raw);
    return true;
  } catch { return false; }
}

export async function installLiveNetwork(context: BrowserContext, localOrigin: string) {
  let enabled = false;
  const blocked: string[] = [];
  await context.route('**/*', async route => {
    const raw = route.request().url();
    if (!allowedDestination(raw, localOrigin, enabled)) {
      blocked.push('destination');
      await route.abort('blockedbyclient');
      return;
    }
    try {
      // Never follow redirects automatically: the next hop could be PROD.
      const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 });
      if (response.status() >= 300 && response.status() < 400) {
        blocked.push('redirect');
        await route.abort('blockedbyclient');
      } else {
        await route.fulfill({ response });
      }
    } catch {
      blocked.push('transport');
      await route.abort('failed');
    }
  });
  // Do not connect to any WebSocket server, including Vite HMR.
  await context.routeWebSocket('**/*', socket => socket.close());
  return { blocked, enableDev: () => { enabled = true; } };
}
