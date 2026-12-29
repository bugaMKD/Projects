import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { loadEnv } from 'vite';
import { assertE2eEnvironment } from '../../src/services/E2eEnvironmentGuard';
import { installLiveNetwork } from '../e2e/live-network';

const local = 'http://127.0.0.1:4173';
const cloudWait = { timeout: 20_000 };

const managementButton = (page: Page) => page.getByRole('navigation', {
  name: 'Workspace sections',
}).getByRole('button', { name: 'Release Management', exact: true });
const nameField = (page: Page) => page.getByLabel('Release name', { exact: true });
const scopeField = (page: Page) => page.getByLabel('Draft release scope (SP)', { exact: true });
const scopeCard = (page: Page, name: string) => page.getByRole('article').filter({
  has: page.getByRole('heading', { name, exact: true }),
});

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

const historicalTab = (page: Page) => page.getByRole('tab', { name: 'Historical Data', exact: true });
const planningTab = (page: Page) => page.getByRole('tab', { name: 'Release Planning', exact: true });
const establishButton = (page: Page) => page.getByRole('button', { name: 'Establish Baseline', exact: true });
const variationField = (page: Page) => page.getByLabel('Forecast variation percentage', { exact: true });
const capacityTable = (page: Page) => page.getByRole('table', { name: 'Future team capacity table', exact: true });
const memberRow = (page: Page, name: string) => capacityTable(page).getByRole('row').filter({
  has: page.getByRole('cell', { name, exact: true }),
});
const historicalInputs = ['Historical delivered SP', 'Historical SE effective days', 'Historical QA effective days'] as const;

async function setHistory(page: Page, values: readonly number[]) {
  await historicalTab(page).click();
  for (let i = 0; i < historicalInputs.length; i++) {
    const field = page.getByLabel(historicalInputs[i], { exact: true });
    await field.fill(String(values[i]));
    await field.press('Tab');
  }
  await planningTab(page).click();
}

async function setVariation(page: Page, percent: number) {
  const field = variationField(page);
  await field.press('Home');
  for (let value = 0; value < percent; value += 5) await field.press('ArrowRight');
  await expect(field).toHaveValue(String(percent));
}

// Explicit numerical inputs; expected values below are calculated independently.
async function newDraft(page: Page, name: string, scope = 100) {
  await readyManagement(page);
  await expect(scopeCard(page, name)).toHaveCount(0);
  await page.getByRole('button', { name: '+ New Release', exact: true }).click();
  await nameField(page).fill(name);
  await nameField(page).press('Tab');
  await setScope(page, scope);
  await setHistory(page, [100, 100, 50]);
  await setVariation(page, 20);
  // Verify the known initial team before using exact forecast expectations.
  await expectMember(page, 'SE capacity', 'SE', '10', '100%');
  await expectMember(page, 'QA capacity', 'QA', '5', '100%');
  await expect(establishButton(page)).toBeEnabled();
}

async function expectMember(page: Page, name: string, role: string, days: string, productivity: string) {
  const row = memberRow(page, name);
  await expect(row).toHaveCount(1);
  for (const value of [name, role, days, productivity]) {
    await expect(row.getByRole('cell', { name: value, exact: true })).toBeVisible();
  }
}

async function expectForecast(page: Page, rates: readonly number[], finishes: readonly number[], locked = false) {
  const heading = locked ? 'Established BL completion forecast' : 'Draft BL completion forecast';
  const section = page.getByRole('tabpanel', { name: 'Release Planning', exact: true })
    .locator('section').filter({ has: page.getByRole('heading', { name: heading, exact: true }) });
  await expect(section).toHaveCount(1);
  const labels = ['BL Optimistic', 'BL Realistic', 'BL Pessimistic'];
  for (let i = 0; i < labels.length; i++) {
    // Forecast rows have visible text but no ARIA row role.
    const row = section.getByText(labels[i], { exact: true }).locator('..');
    await expect(row.getByText(rates[i] + ' SP/sprint', { exact: true })).toBeVisible();
    await expect(row.getByText('Sprint ' + finishes[i], { exact: true })).toBeVisible();
  }
}

async function openRelease(page: Page, name: string) {
  await readyManagement(page);
  const card = scopeCard(page, name);
  await expect(card).toHaveCount(1, cloudWait);
  await card.getByRole('button', { name: 'Open ' + name, exact: true }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible(cloudWait);
  await expect(managementButton(page)).toBeEnabled(cloudWait);
}

async function establish(page: Page) {
  await expect(establishButton(page)).toBeEnabled();
  await establishButton(page).click();
  await expect(page.getByText('Baseline established · Inputs locked', { exact: true })).toBeVisible(cloudWait);
  await expect(managementButton(page)).toBeEnabled(cloudWait);
  await expect(page.getByText('Saving…', { exact: true })).toBeHidden(cloudWait);
}

// User-visible completed sprint table; no direct repository calls.
const sprintHistory = (page: Page) => page.getByRole('tabpanel', { name: 'Release Planning', exact: true })
  .locator('section').filter({ has: page.getByRole('heading', { name: 'Completed sprint history', exact: true }) });
const sprintTable = (page: Page) => sprintHistory(page).getByRole('table');
const sprintRow = (page: Page, n: number) => sprintTable(page).getByRole('row').filter({
  has: page.getByRole('cell', { name: 'Sprint ' + n, exact: true }),
});
const nextPoints = (page: Page) => page.getByLabel('Completed story points for next sprint', { exact: true });
const nextSE = (page: Page) => page.getByLabel('Actual SE effective days for next sprint', { exact: true });
const nextQA = (page: Page) => page.getByLabel('Actual QA effective days for next sprint', { exact: true });
const saveSprint = (page: Page, n: number) => page.getByRole('button', { name: 'Save Sprint ' + n, exact: true });
const previewNotice = (page: Page) => page.getByText('Unsaved actuals preview', { exact: true });
const releaseMetrics = (page: Page) => page.getByRole('region', { name: 'Release metrics', exact: true });
const deliveryMetric = (page: Page, label: string) =>
  releaseMetrics(page).getByRole('article').filter({ has: page.getByText(label, { exact: true }) });

async function recordActual(page: Page, n: number, points: number, se: number, qa: number) {
  await expect(nextPoints(page)).toBeEnabled(cloudWait);
  await nextPoints(page).fill(String(points));
  await nextSE(page).fill(String(se));
  await nextQA(page).fill(String(qa));
  await expect(saveSprint(page, n)).toBeEnabled();
  await saveSprint(page, n).click();
  await expect(sprintRow(page, n)).toBeVisible(cloudWait);
  await expect(saveSprint(page, n + 1)).toBeVisible(cloudWait);
  await expect(managementButton(page)).toBeEnabled(cloudWait);
  await expect(nextPoints(page)).toBeEnabled(cloudWait);
  await expect(nextPoints(page)).toHaveValue('', cloudWait);
  await expect(nextSE(page)).toHaveValue('');
  await expect(nextQA(page)).toHaveValue('');
}

async function expectSprint(page: Page, n: number, points: number, se: number | null, qa: number | null,
  balance: string, cumulative: number, baseline: number, variance: number) {
  const row = sprintRow(page, n);
  await expect(row).toHaveCount(1);
  // The public table exposes these columns in this order.
  const expected = ['Sprint ' + n, points + ' SP', se === null ? 'Not recorded' : String(se),
    qa === null ? 'Not recorded' : String(qa), balance, cumulative + ' SP', baseline + ' SP',
    (variance > 0 ? '+' : '') + variance + ' SP'];
  for (let i = 0; i < expected.length; i++) {
    await expect(row.getByRole('cell').nth(i)).toHaveText(expected[i]);
  }
}

async function expectCount(page: Page, n: number) {
  // One header row plus the completed sprint rows.
  await expect(sprintTable(page).getByRole('row')).toHaveCount(n + 1);
  await expect(page.getByText('Completed sprint ' + n, { exact: true })).toBeVisible();
}

async function expectTotals(page: Page, done: number, remaining: number, gap: number) {
  await expect(deliveryMetric(page, 'Actual delivered').getByText(done + ' SP', { exact: true })).toBeVisible();
  await expect(deliveryMetric(page, 'Remaining backlog').getByText(remaining + ' SP', { exact: true })).toBeVisible();
  await expect(deliveryMetric(page, 'Against realistic plan').getByText((gap > 0 ? '+' : '') + gap + ' SP', { exact: true })).toBeVisible();
}

async function editActual(page: Page, n: number, points: number, se: number | null, qa: number | null) {
  await sprintRow(page, n).getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Edit Sprint ' + n + ' completed SP', { exact: true }).fill(String(points));
  await page.getByLabel('Edit Sprint ' + n + ' SE effective days', { exact: true }).fill(se === null ? '' : String(se));
  await page.getByLabel('Edit Sprint ' + n + ' QA effective days', { exact: true }).fill(qa === null ? '' : String(qa));
}

async function applyPreview(page: Page, n: number) {
  await sprintRow(page, n).getByRole('button', { name: 'Apply Preview', exact: true }).click();
  await expect(previewNotice(page)).toBeVisible();
}

async function savePreview(page: Page) {
  const preview = page.getByRole('status').filter({ has: previewNotice(page) });
  const save = preview.getByRole('button', { name: 'Save Changes', exact: true });
  await expect(save).toBeEnabled(cloudWait);
  await save.click();
  await expect(previewNotice(page)).toBeHidden(cloudWait);
  await expect(managementButton(page)).toBeEnabled(cloudWait);
  await expect(nextPoints(page)).toBeEnabled(cloudWait);
}

async function expectChartActual(page: Page, n: number, cumulative: number) {
  // Only the Actual delivered series enables visible line markers; BL series do not.
  // Use the rendered user-facing SVG marker and hover to read the chart tooltip.
  const chart = page.getByRole('heading', { name: 'Release burn-up', exact: true }).locator('../..');
  await expect(chart.getByText('Actual delivered', { exact: true })).toBeVisible();
  const dots = chart.locator('circle.recharts-line-dot');
  await expect(dots).toHaveCount(n + 1); // Start plus each completed sprint
  await dots.nth(n).hover();
  const tooltip = chart.locator('.recharts-tooltip-wrapper');
  await expect(tooltip).toBeVisible();
  await expect(tooltip.getByText('S' + n, { exact: true })).toBeVisible();
  const actualItem = tooltip.locator('.recharts-tooltip-item').filter({
    has: page.getByText('Actual delivered', { exact: true }),
  });
  await expect(actualItem.getByText(String(cumulative), { exact: true })).toBeVisible();
  // Move away to dismiss the tooltip before further assertions.
  await page.getByRole('heading', { name: 'Release burn-up', exact: true }).hover();
}

test.describe('E2E 3.0 - actual sprint delivery (DEV)', () => {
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

  test('C01 - user records completed sprints only with valid non-negative actual inputs', async ({ page }) => {
    await newDraft(page, ownName('C01'));
    await expect(nextPoints(page)).toBeDisabled();
    await expect(saveSprint(page, 1)).toBeDisabled();
    await establish(page);
    await expectCount(page, 0);
    await expect(saveSprint(page, 1)).toBeDisabled();
    await nextPoints(page).fill('12');
    await nextSE(page).fill('8');
    await expect(saveSprint(page, 1)).toBeDisabled(); // QA missing
    await nextQA(page).fill('-1');
    await expect(saveSprint(page, 1)).toBeDisabled();
    await nextQA(page).fill('4');
    await nextPoints(page).fill('-1');
    await expect(saveSprint(page, 1)).toBeDisabled();
    await nextPoints(page).fill('12');
    await nextSE(page).fill('-1');
    await expect(saveSprint(page, 1)).toBeDisabled();
    await recordActual(page, 1, 12, 8, 4);
    await expectSprint(page, 1, 12, 8, 4, 'Balanced', 12, 10, 2);
    await expectCount(page, 1);
    // Zero is a legitimate recorded value, not a missing value.
    await recordActual(page, 2, 0, 0, 0);
    await expectSprint(page, 2, 0, 0, 0, 'No delivery capacity', 12, 20, -8);
    await expectCount(page, 2);
  });

  test('C02 - user previews and saves a sprint correction and later cumulative results update', async ({ page }) => {
    const name = ownName('C02');
    await newDraft(page, name);
    await establish(page);
    await recordActual(page, 1, 8, 8, 4);
    await recordActual(page, 2, 10, 10, 5);
    await editActual(page, 1, 14, 9, 4);
    // Editing alone must not change the displayed cumulative value.
    await expectTotals(page, 18, 82, -2);
    await applyPreview(page, 1);
    await expect(nextPoints(page)).toBeDisabled();
    await expect(saveSprint(page, 3)).toBeDisabled();
    await expectSprint(page, 1, 14, 9, 4, 'QA limiting', 14, 10, 4);
    await expectSprint(page, 2, 10, 10, 5, 'Balanced', 24, 20, 4);
    await expectTotals(page, 24, 76, 4);
    await savePreview(page);
    await management(page);
    await openRelease(page, name);
    await expectCount(page, 2);
    await expectSprint(page, 1, 14, 9, 4, 'QA limiting', 14, 10, 4);
    await expectSprint(page, 2, 10, 10, 5, 'Balanced', 24, 20, 4);
  });

  test('C03 - user cancels an edit or discards a preview without changing saved sprint history', async ({ page }) => {
    const name = ownName('C03');
    await newDraft(page, name);
    await establish(page);
    await recordActual(page, 1, 11, 10, 5);
    await recordActual(page, 2, 9, 6, 4);
    await editActual(page, 1, 50, 1, 1);
    await sprintRow(page, 1).getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(previewNotice(page)).toHaveCount(0);
    await expectSprint(page, 1, 11, 10, 5, 'Balanced', 11, 10, 1);
    await editActual(page, 1, 30, 2, 2);
    await applyPreview(page, 1);
    await expectTotals(page, 39, 61, 19);
    await page.getByRole('button', { name: 'Discard Preview', exact: true }).click();
    await expect(previewNotice(page)).toHaveCount(0);
    await expect(nextPoints(page)).toBeEnabled();
    await expectCount(page, 2);
    await expectSprint(page, 1, 11, 10, 5, 'Balanced', 11, 10, 1);
    await expectSprint(page, 2, 9, 6, 4, 'SE limiting', 20, 20, 0);
    await expectTotals(page, 20, 80, 0);
    await management(page);
    await page.reload();
    await openRelease(page, name);
    await expectSprint(page, 1, 11, 10, 5, 'Balanced', 11, 10, 1);
    await expectSprint(page, 2, 9, 6, 4, 'SE limiting', 20, 20, 0);
  });

  test('C04 - user sees actual SE QA capacity balance based on frozen historical productivity', async ({ page }) => {
    await newDraft(page, ownName('C04'));
    await establish(page);
    // Independent reference: 100/100 = 1 SP per SE day; 100/50 = 2 SP per QA day.
    await recordActual(page, 1, 8, 10, 5);
    await expectSprint(page, 1, 8, 10, 5, 'Balanced', 8, 10, -2);
    await recordActual(page, 2, 5, 4, 5);
    await expectSprint(page, 2, 5, 4, 5, 'SE limiting', 13, 20, -7);
    await recordActual(page, 3, 9, 10, 2);
    await expectSprint(page, 3, 9, 10, 2, 'QA limiting', 22, 30, -8);
    await recordActual(page, 4, 0, 0, 0);
    await expectSprint(page, 4, 0, 0, 0, 'No delivery capacity', 22, 40, -18);
    await editActual(page, 3, 9, null, 2);
    await applyPreview(page, 3);
    await expectSprint(page, 3, 9, null, 2, 'Not available', 22, 30, -8);
    await page.getByRole('button', { name: 'Discard Preview', exact: true }).click();
    await expectSprint(page, 3, 9, 10, 2, 'QA limiting', 22, 30, -8);
  });

  test('C05 - user sees cumulative delivery backlog variance and chart updates after recording actuals', async ({ page }) => {
    await newDraft(page, ownName('C05'));
    await establish(page);
    await expectTotals(page, 0, 100, 0);
    await recordActual(page, 1, 13, 10, 5);
    await expectTotals(page, 13, 87, 3);
    await expectChartActual(page, 1, 13);
    await recordActual(page, 2, 12, 9, 5);
    await expectSprint(page, 2, 12, 9, 5, 'SE limiting', 25, 20, 5);
    await expectTotals(page, 25, 75, 5);
    await expectChartActual(page, 2, 25);
  });

  test('C06 - user reopens saved actuals beyond the pessimistic finish without changing established BL', async ({ page }) => {
    const name = ownName('C06');
    await newDraft(page, name, 20);
    await establish(page);
    // Scope 20; original rates 12,10,8 complete in 2,2,3 sprints.
    await expectForecast(page, [12, 10, 8], [2, 2, 3], true);
    const cfRealistic = page.locator('[aria-label="Current Forecast scenarios"]').getByText('CF Realistic', { exact: true }).locator('..');
    await expect(cfRealistic.getByText('Sprint 2', { exact: true })).toBeVisible();
    await recordActual(page, 1, 6, 10, 5);
    await expect(cfRealistic.getByText('Sprint 3', { exact: true })).toBeVisible();
    await recordActual(page, 2, 7, 10, 5);
    await recordActual(page, 3, 4, 10, 5);
    await recordActual(page, 4, 5, 10, 5);
    await expectSprint(page, 4, 5, 10, 5, 'Balanced', 22, 20, 2);
    await expectTotals(page, 22, 0, 2);
    await expect(cfRealistic.getByText('Sprint 4', { exact: true })).toBeVisible();
    await expectForecast(page, [12, 10, 8], [2, 2, 3], true);
    await editActual(page, 2, 8, 10, 5);
    await applyPreview(page, 2);
    await savePreview(page);
    await management(page);
    const card = scopeCard(page, name);
    await expect(card.getByText('Established BL', { exact: true })).toBeVisible();
    await expect(card.getByText('23 SP', { exact: true })).toBeVisible();
    await page.reload();
    await openRelease(page, name);
    await expectCount(page, 4);
    await expectSprint(page, 2, 8, 10, 5, 'Balanced', 14, 20, -6);
    await expectSprint(page, 4, 5, 10, 5, 'Balanced', 23, 20, 3);
    await expectTotals(page, 23, 0, 3);
    await expect(cfRealistic.getByText('Sprint 4', { exact: true })).toBeVisible();
    await expectForecast(page, [12, 10, 8], [2, 2, 3], true);
    await expect(page.getByText('Baseline established · Inputs locked', { exact: true })).toBeVisible();
  });
});
