import { test, expect } from './environment';
import { assertE2eEnvironment, assertE2eSupabaseRequestUrl } from '../../src/services/E2eEnvironmentGuard';

const dev = 'https://dlxcwkeroaaksuawrnyy.supabase.co';
const prod = 'https://wfhjdbhuxhinbqdowwav.supabase.co';
const fakeKey = 'sb_publishable_test_only';

test('preflight accepts DEV and rejects PROD, unknown and missing configuration', () => {
  expect(() => assertE2eEnvironment(dev, fakeKey)).not.toThrow();
  for (const url of [prod, 'https://unknown.example', undefined]) {
    expect(() => assertE2eEnvironment(url, fakeKey)).toThrow(/E2E blocked/);
  }
  expect(() => assertE2eEnvironment(dev, 'sb_secret_fake')).toThrow(/E2E blocked/);
});

test('request guard rejects PROD without issuing any request', () => {
  expect(() => assertE2eSupabaseRequestUrl(dev + '/rest/v1/psp_releases')).not.toThrow();
  expect(() => assertE2eSupabaseRequestUrl(prod + '/rest/v1/psp_releases')).toThrow(/E2E blocked/);
});

test('offline browser blocks a synthetic remote fetch', async ({ page, blockedRequests }) => {
  await page.goto('/?local-workspace=1');
  const outcome = await page.evaluate(async () => {
    try { await fetch('https://psp-e2e-offline.invalid/probe'); return 'unexpected success'; }
    catch { return 'blocked'; }
  });
  expect(outcome).toBe('blocked');
  expect(blockedRequests).toContain('https://psp-e2e-offline.invalid');
});
