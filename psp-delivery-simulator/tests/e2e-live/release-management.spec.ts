import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { loadEnv } from 'vite';
import { assertE2eEnvironment } from '../../src/services/E2eEnvironmentGuard';
import { installLiveNetwork } from '../e2e/live-network';

const local = 'http://127.0.0.1:4173';
const cloudWait = { timeout: 20_000 };
const discardMessage = 'There are unsaved changes. Discard them?';

const managementButton = (page: Page) => page.getByRole('navigation', {
  name: 'Workspace sections',
}).getByRole('button', { name: 'Release Management', exact: true });
const nameField = (page: Page) => page.getByLabel('Release name', { exact: true });
const scopeField = (page: Page) => page.getByLabel('Draft release scope (SP)', { exact: true });
const scopeCard = (page: Page, name: string) => page.getByRole('article').filter({
  has: page.getByRole('heading', { name, exact: true }),
});
const historicalField = (page: Page) => page.getByLabel('Historical delivered SP', { exact: true });

async function readyManagement(page: Page) {
  await expect(page.getByRole('heading', { name: 'Release Management', exact: true })).toBeVisible(cloudWait);
  await expect(page.getByRole('button', { name: '+ New Release', exact: true })).toBeVisible(cloudWait);
  await expect(managementButton(page)).toBeEnabled(cloudWait);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('status', { name: 'Development environment' })).toHaveText('DEV');
  await expect(page.getByText(process.env.PSP_E2E_EMAIL!, { exact: true })).toBeVisible();
}

async function management(page: Page) {
  await managementButton(page).click();
  await readyManagement(page);
}

async function setScope(page: Page, scope: number) {
  await scopeField(page).fill(String(scope));
  await scopeField(page).press('Tab');
  await expect(scopeField(page)).toHaveValue(String(scope));
}

async function setHistorical(page: Page, points: number) {
  await page.getByRole('tab', { name: 'Historical Data', exact: true }).click();
  await historicalField(page).fill(String(points));
  await historicalField(page).press('Tab');
  await page.getByRole('tab', { name: 'Release Planning', exact: true }).click();
}

async function expectHistorical(page: Page, points: number) {
  await page.getByRole('tab', { name: 'Historical Data', exact: true }).click();
  await expect(historicalField(page)).toHaveValue(String(points));
  await page.getByRole('tab', { name: 'Release Planning', exact: true }).click();
}

async function save(page: Page) {
  await expect(page.getByText('Unsaved changes', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
  await expect(page.getByText('All draft changes saved', { exact: true })).toBeVisible(cloudWait);
  await expect(managementButton(page)).toBeEnabled(cloudWait);
  await expect(page.getByText('Saving…', { exact: true })).toBeHidden(cloudWait);
}

async function createDraft(page: Page, name: string, scope: number, historical?: number, variationPercent?: number) {
  await readyManagement(page);
  await expect(scopeCard(page, name)).toHaveCount(0);
  await page.getByRole('button', { name: '+ New Release', exact: true }).click();
  await nameField(page).fill(name);
  await nameField(page).press('Tab');
  await setScope(page, scope);
  if (historical !== undefined) await setHistorical(page, historical);
  if (variationPercent !== undefined) {
    const variation = page.getByLabel('Forecast variation percentage', { exact: true });
    await variation.press('Home');
    for (let value = 0; value < variationPercent; value += 5) await variation.press('ArrowRight');
    await expect(variation).toHaveValue(String(variationPercent));
  }
  await save(page);
}

async function openDraft(page: Page, name: string, scope: number) {
  await readyManagement(page);
  const card = scopeCard(page, name);
  await expect(card).toHaveCount(1, cloudWait);
  await card.getByRole('button', { name: 'Open ' + name, exact: true }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible(cloudWait);
  await expect(nameField(page)).toHaveValue(name);
  await expect(scopeField(page)).toHaveValue(String(scope));
}

// Explicitly accept only the exact expected confirmation; dismiss anything else.
async function confirmAction(page: Page, action: () => Promise<void>, message: string, accept: boolean) {
  const handled = page.waitForEvent('dialog', { timeout: 10_000 }).then(async dialog => {
    const actual = dialog.message();
    const matches = dialog.type() === 'confirm' && actual === message;
    if (matches && accept) await dialog.accept();
    else await dialog.dismiss();
    expect(dialog.type()).toBe('confirm');
    expect(actual).toBe(message);
  });
  await Promise.all([handled, action()]);
}

async function deleteDraft(page: Page, name: string) {
  const card = scopeCard(page, name);
  await expect(card).toHaveCount(1, cloudWait);
  await confirmAction(page,
    () => card.getByRole('button', { name: 'Delete ' + name, exact: true }).click(),
    'Delete cloud release "' + name + '"? This cannot be undone.', true);
  await readyManagement(page);
  await expect(card).toHaveCount(0, cloudWait);
}

test.describe('E2E 1.0 - individual release management (DEV)', () => {
  // Per-test state; the existing live config uses fresh contexts and one worker.
  let names: string[];
  let prefix: string;
  let gate: Awaited<ReturnType<typeof installLiveNetwork>> | undefined;
  function ownName(suffix: string) {
    const name = prefix + ' ' + suffix;
    names.push(name);
    return name;
  }

  test.beforeEach(async ({ context, page }) => {
    test.setTimeout(120_000);
    names = [];
    prefix = 'E2E ' + randomUUID();
    gate = undefined;

    // Mirror the validated 0.2 auth preflight. No remote request before DEV verification.
    const env = loadEnv('development', process.cwd(), 'VITE_');
    assertE2eEnvironment(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY);
    const email = process.env.PSP_E2E_EMAIL;
    const password = process.env.PSP_E2E_PASSWORD;
    if (!email || !password || !/^psp-e2e(?:[+._-][a-z0-9]+)?@example\.com$/i.test(email)) {
      throw new Error('E2E blocked: dedicated DEV credentials missing.');
    }
    gate = await installLiveNetwork(context, local);
    await page.goto('/?local-workspace=1');
    const runtime = await page.evaluate(async () => {
      const path = '/tests/e2e-live/runtime-config.ts';
      const m = await import(/* @vite-ignore */ path);
      return { url: m.url, key: m.key };
    });
    assertE2eEnvironment(runtime.url, runtime.key);
    if (runtime.url !== env.VITE_SUPABASE_URL || runtime.key !== env.VITE_SUPABASE_PUBLISHABLE_KEY) {
      throw new Error('E2E blocked: running Vite configuration differs from preflight.');
    }
    if (gate.blocked.length) throw new Error('E2E blocked: unexpected network traffic during preflight.');
    gate.enableDev();
    await page.goto('/');
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await readyManagement(page);
  });

  test.afterEach(async ({ context, page }) => {
    try {
      if (names?.length) {
        // Finish an in-flight write before looking for persisted records.
        // Use a fresh tab so a dirty workspace cannot suppress cleanup navigation.
        if (!page.isClosed()) {
          await expect(page.getByText('Cloud operation in progress…', { exact: true })).toBeHidden(cloudWait);
        }
        const cleanup = await context.newPage();
        try {
          await cleanup.goto('/');
          await readyManagement(cleanup);
          for (const name of [...names].reverse()) {
            const card = scopeCard(cleanup, name);
            const count = await card.count();
            if (count > 1) throw new Error('Cleanup refused ambiguous release: ' + name);
            if (count === 1) await deleteDraft(cleanup, name);
          }
        } finally {
          await cleanup.close();
        }
      }
    } catch (error) {
      throw new Error('DEV cleanup not confirmed for test-owned names: ' + names.join(', '), { cause: error });
    } finally {
      if (gate) expect(gate.blocked, 'No denied destination, redirect or transport failure').toEqual([]);
    }
  });

  test('A01 - user creates and saves a new draft release in Release Management', async ({ page }) => {
    const name = ownName('A01');
    await createDraft(page, name, 123);
    await management(page);
    const card = scopeCard(page, name);
    await expect(card).toHaveCount(1);
    await expect(card.getByText('123 SP', { exact: true })).toBeVisible();
    await expect(card.getByText('Draft BL', { exact: true })).toBeVisible();
    await expect(card.getByText('0 SP', { exact: true })).toBeVisible();
    await expect(card.getByText('Not established', { exact: true })).toBeVisible();
  });

  test('A02 - user reopens a saved draft after reload and sees its configuration', async ({ page }) => {
    const name = ownName('A02');
    await createDraft(page, name, 147, 120, 25);
    const variation = page.getByLabel('Forecast variation percentage', { exact: true });
    await management(page);
    await page.reload();
    await openDraft(page, name, 147);
    await expect(variation).toHaveValue('25');
    await expectHistorical(page, 120);
    await expect(page.getByText('All draft changes saved', { exact: true })).toBeVisible();
  });

  test('A03 - user duplicates a draft, edits the copy and preserves the original', async ({ page }) => {
    const source = ownName('A03');
    const copy = source + ' (Copy)';
    names.push(copy);
    await createDraft(page, source, 160, 130);
    await management(page);
    await expect(scopeCard(page, copy)).toHaveCount(0);
    await scopeCard(page, source).getByRole('button', { name: 'Duplicate ' + source, exact: true }).click();
    await expect(nameField(page)).toHaveValue(copy, cloudWait);
    await expect(scopeField(page)).toHaveValue('160');
    await expectHistorical(page, 130);
    await setScope(page, 180);
    await save(page);
    await management(page);
    await expect(scopeCard(page, source).getByText('160 SP', { exact: true })).toBeVisible();
    await expect(scopeCard(page, copy).getByText('180 SP', { exact: true })).toBeVisible();
    await openDraft(page, source, 160);
    await expectHistorical(page, 130);
    await management(page);
    await openDraft(page, copy, 180);
    await expectHistorical(page, 130);
  });

  test('A04 - user confirms deletion and the saved release stays removed after reload', async ({ page }) => {
    const name = ownName('A04');
    await createDraft(page, name, 111);
    await management(page);
    await deleteDraft(page, name);
    await page.reload();
    await readyManagement(page);
    await expect(scopeCard(page, name)).toHaveCount(0);
  });

  test('A05 - user can cancel leaving unsaved changes or discard them without overwriting the saved draft', async ({ page }) => {
    const name = ownName('A05');
    await createDraft(page, name, 140);
    await setScope(page, 190);
    await expect(page.getByText('Unsaved changes', { exact: true })).toBeVisible();
    await confirmAction(page, () => managementButton(page).click(), discardMessage, false);
    await expect(nameField(page)).toHaveValue(name);
    await expect(scopeField(page)).toHaveValue('190');
    await expect(page.getByText('Unsaved changes', { exact: true })).toBeVisible();
    await confirmAction(page, () => managementButton(page).click(), discardMessage, true);
    await readyManagement(page);
    await openDraft(page, name, 140);
    await expect(page.getByText('All draft changes saved', { exact: true })).toBeVisible();
  });

  test('A06 - user switches between two releases and edits one without changing the other', async ({ page }) => {
    const first = ownName('A06 first');
    const second = ownName('A06 second');
    await createDraft(page, first, 150, 110);
    await management(page);
    await createDraft(page, second, 210, 175);
    await management(page);
    await openDraft(page, first, 150);
    await expectHistorical(page, 110);
    await setScope(page, 165);
    await setHistorical(page, 115);
    await save(page);
    await management(page);
    await openDraft(page, second, 210);
    await expectHistorical(page, 175);
    await management(page);
    await openDraft(page, first, 165);
    await expectHistorical(page, 115);
  });
});
