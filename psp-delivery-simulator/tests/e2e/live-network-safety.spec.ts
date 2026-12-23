import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { allowedDestination, installLiveNetwork } from './live-network';

const dev = 'https://dlxcwkeroaaksuawrnyy.supabase.co';
const prod = 'https://wfhjdbhuxhinbqdowwav.supabase.co';
const local = 'http://127.0.0.1:4173';

test('live allowlist permits only local and approved DEV destinations after activation', () => {
  expect(allowedDestination(local + '/x', local, false)).toBe(true);
  expect(allowedDestination(dev + '/auth/v1/token', local, false)).toBe(false);
  expect(allowedDestination(dev + '/auth/v1/token', local, true)).toBe(true);
  for (const url of [prod, 'https://unknown.invalid', dev + '.invalid', dev + '@unknown.invalid', dev.replace('https:', 'http:'), 'http://127.0.0.1:4174', 'wss://unknown.invalid']) {
    expect(allowedDestination(url, local, true)).toBe(false);
  }
});

test('browser gate denies remote requests before activation and denies PROD after activation', async ({ context, page }) => {
  const gate = await installLiveNetwork(context, local);
  await page.goto('/?local-workspace=1');
  const fetchOutcome = (url: string) => page.evaluate(async target => {
    try { await fetch(target); return 'unexpected success'; } catch { return 'blocked'; }
  }, url);
  expect(await fetchOutcome(dev + '/offline-probe')).toBe('blocked');
  gate.enableDev();
  expect(await fetchOutcome(prod + '/offline-probe')).toBe('blocked');
  expect(await fetchOutcome('https://unknown.invalid/probe')).toBe('blocked');
  expect(gate.blocked).toEqual(['destination', 'destination', 'destination']);
});

test('actual HTTP redirect is rejected without following the next hop', async ({ context, page }) => {
  let redirectHits = 0;
  let forbiddenHits = 0;
  const server = createServer((req, res) => {
    if (req.url === '/redirect') {
      redirectHits++;
      res.writeHead(302, { Location: '/forbidden' }); res.end();
    } else if (req.url === '/forbidden') { forbiddenHits++; res.end('unexpected'); }
    else { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<html><body>Local probe</body></html>'); }
  });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Local probe server unavailable');
    const origin = `http://127.0.0.1:${address.port}`;
    const gate = await installLiveNetwork(context, origin);
    gate.enableDev();
    await page.goto(origin);
    expect(await page.evaluate(async () => { try { await fetch('/redirect'); return 'unexpected success'; } catch { return 'blocked'; } })).toBe('blocked');
    expect(redirectHits).toBe(1);
    expect(forbiddenHits).toBe(0);
    expect(gate.blocked).toContain('redirect');
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('browser WebSocket is closed without connecting to an external server', async ({ context, page }) => {
  await installLiveNetwork(context, local);
  await page.goto('/?local-workspace=1');
  const outcome = await page.evaluate(() => new Promise<string>(resolve => {
    const ws = new WebSocket('wss://unknown.invalid/probe');
    ws.onopen = () => resolve('unexpected connection');
    ws.onclose = () => resolve('closed');
    ws.onerror = () => resolve('closed');
  }));
  expect(outcome).toBe('closed');
});
