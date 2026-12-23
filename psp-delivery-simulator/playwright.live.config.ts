import { defineConfig } from '@playwright/test';
import { loadEnv } from 'vite';
import offlineConfig from './playwright.config';
import { assertE2eEnvironment } from './src/services/E2eEnvironmentGuard';

const env = loadEnv('development', process.cwd(), 'VITE_');
assertE2eEnvironment(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY);
const credentials = loadEnv('e2e', process.cwd(), 'PSP_E2E_');
if (!/^psp-e2e(?:[+._-][a-z0-9]+)?@example\.com$/i.test(credentials.PSP_E2E_EMAIL ?? '') || !credentials.PSP_E2E_PASSWORD) {
  throw new Error('E2E blocked: configure a dedicated psp-e2e@example.com DEV account in .env.e2e.local.');
}
// Workers inherit only the explicitly selected credentials. No auth state files.
process.env.PSP_E2E_EMAIL = credentials.PSP_E2E_EMAIL;
process.env.PSP_E2E_PASSWORD = credentials.PSP_E2E_PASSWORD;

export default defineConfig({
  ...offlineConfig,
  testDir: './tests/e2e-live',
  timeout: 60_000,
  reporter: 'dot',
});
