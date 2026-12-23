import { test, expect } from '@playwright/test';
import { loadEnv } from 'vite';
import { assertE2eEnvironment } from '../../src/services/E2eEnvironmentGuard';
import { installLiveNetwork } from '../e2e/live-network';

const local = 'http://127.0.0.1:4173';

test('dedicated DEV user signs in, sees Release Management and signs out', async ({ context, page }) => {
  const env = loadEnv('development', process.cwd(), 'VITE_');
  assertE2eEnvironment(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY);
  const email = process.env.PSP_E2E_EMAIL;
  const password = process.env.PSP_E2E_PASSWORD;
  if (!email || !password || !/^psp-e2e(?:[+._-][a-z0-9]+)?@example\.com$/i.test(email)) throw new Error('E2E blocked: dedicated DEV credentials missing.');
  const gate = await installLiveNetwork(context, local);
  // Start with all remote traffic blocked, then read the actual Vite-served values.
  await page.goto('/?local-workspace=1');
  const runtime = await page.evaluate(async () => {
    const path = '/tests/e2e-live/runtime-config.ts';
    const m = await import(/* @vite-ignore */ path);
    return { url: m.url, key: m.key };
  });
  assertE2eEnvironment(runtime.url, runtime.key);
  if (runtime.url !== env.VITE_SUPABASE_URL || runtime.key !== env.VITE_SUPABASE_PUBLISHABLE_KEY) throw new Error('E2E blocked: running Vite configuration differs from preflight.');
  if (gate.blocked.length) throw new Error('E2E blocked: unexpected network traffic during preflight.');
  gate.enableDev();
  await page.goto('/');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Release Management', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '+ New Release', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  expect(gate.blocked).toEqual([]);
});
