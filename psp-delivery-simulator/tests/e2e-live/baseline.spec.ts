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

async function save(page: Page) {
  await expect(page.getByText('Unsaved changes', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Save Draft', exact: true }).click();
  await expect(page.getByText('All draft changes saved', { exact: true })).toBeVisible(cloudWait);
  await expect(managementButton(page)).toBeEnabled(cloudWait);
  await expect(page.getByText('Saving…', { exact: true })).toBeHidden(cloudWait);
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
const saveButton = (page: Page) => page.getByRole('button', { name: 'Save Draft', exact: true });
const variationField = (page: Page) => page.getByLabel('Forecast variation percentage', { exact: true });
const capacityTable = (page: Page) => page.getByRole('table', { name: 'Future team capacity table', exact: true });
const memberRow = (page: Page, name: string) => capacityTable(page).getByRole('row').filter({
  has: page.getByRole('cell', { name, exact: true }),
});
const memberButton = (page: Page, name: string, action: string) =>
  capacityTable(page).getByRole('button', { name: action + ' ' + name, exact: true });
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

async function expectHistory(page: Page, values: readonly number[], locked = false) {
  await historicalTab(page).click();
  if (locked) {
    await page.getByRole('region', { name: 'BL historical productivity', exact: true })
      .getByText('Historical Productivity', { exact: true }).click();
  }
  for (let i = 0; i < historicalInputs.length; i++) {
    const field = page.getByLabel(historicalInputs[i], { exact: true });
    await expect(field).toBeVisible();
    await expect(field).toHaveValue(String(values[i]));
    if (locked) await expect(field).toBeDisabled();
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

async function editMember(page: Page, name: string, index: number, days: number, productivity: number) {
  await memberButton(page, name, 'Edit').click();
  await page.getByLabel('Available days per sprint ' + index, { exact: true }).fill(String(days));
  await page.getByLabel('Productivity percent ' + index, { exact: true }).fill(String(productivity));
  await memberButton(page, name, 'Apply changes for').click();
  await expect(memberButton(page, name, 'Edit')).toBeVisible();
}

function metric(page: Page, label: string) {
  return page.getByRole('article').filter({ has: page.getByText(label, { exact: true }) });
}

async function expectCapacity(page: Page, se: number, qa: number, realistic: number, finish: number) {
  await expect(metric(page, 'SE potential throughput').getByText(se + ' SP/sprint', { exact: true })).toBeVisible();
  await expect(metric(page, 'QA potential throughput').getByText(qa + ' SP/sprint', { exact: true })).toBeVisible();
  await expect(metric(page, 'Forecasted realistic velocity').getByText(realistic + ' SP/sprint', { exact: true })).toBeVisible();
  await expect(metric(page, 'Expected realistic completion').getByText('Sprint ' + finish, { exact: true })).toBeVisible();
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

async function expectBlocked(page: Page) {
  await expect(saveButton(page)).toBeDisabled();
  await expect(establishButton(page)).toBeDisabled();
}

test.describe('E2E 2.0 - baseline configuration and establishment (DEV)', () => {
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

  test('B01 - user applies scope and variation and sees all three completion forecasts', async ({ page }) => {
    await newDraft(page, ownName('B01'), 80);
    await expectForecast(page, [12, 10, 8], [7, 8, 10]);
    await scopeField(page).fill('100');
    // Scope changes are staged until the field is left.
    await expectForecast(page, [12, 10, 8], [7, 8, 10]);
    await expectBlocked(page);
    await scopeField(page).press('Tab');
    await expectForecast(page, [12, 10, 8], [9, 10, 13]);
    await setVariation(page, 0);
    await expectForecast(page, [10, 10, 10], [10, 10, 10]);
    await setVariation(page, 20);
    await expectForecast(page, [12, 10, 8], [9, 10, 13]);
  });

  test('B02 - user updates historical productivity totals and reopens the saved forecast', async ({ page }) => {
    const name = ownName('B02');
    await newDraft(page, name);
    await expectCapacity(page, 10, 10, 10, 10);
    // 150/100 * 10 = 15; 150/50 * 5 = 15.
    await setHistory(page, [150, 100, 50]);
    await expectCapacity(page, 15, 15, 15, 7);
    // Change historical role totals as well: min(150/150*10, 150/75*5) = 10.
    await setHistory(page, [150, 150, 75]);
    await expectCapacity(page, 10, 10, 10, 10);
    await save(page);
    await management(page);
    await openRelease(page, name);
    await expectHistory(page, [150, 150, 75]);
    await expectCapacity(page, 10, 10, 10, 10);
  });

  test('B03 - user edits adds and removes future capacity and saves the constrained forecast', async ({ page }) => {
    const name = ownName('B03');
    await newDraft(page, name);
    // 8 * 75% = 6 SE effective days; historical SE rate = 1.
    await editMember(page, 'SE capacity', 1, 8, 75);
    await expectCapacity(page, 6, 10, 6, 17);
    // 2 QA days * historical QA rate 2 = 4.
    await editMember(page, 'QA capacity', 2, 2, 100);
    await expectCapacity(page, 6, 4, 4, 25);
    await page.getByRole('button', { name: '+ Add QA', exact: true }).click();
    await expectMember(page, 'QA 1', 'QA', '0', '100%');
    await editMember(page, 'QA 1', 3, 3, 100);
    await expectCapacity(page, 6, 10, 6, 17);
    await confirmAction(page, () => memberButton(page, 'QA 1', 'Remove').click(),
      'Remove QA 1 from future capacity?', true);
    await expect(memberRow(page, 'QA 1')).toHaveCount(0);
    await expectCapacity(page, 6, 4, 4, 25);
    await save(page);
    await management(page);
    await openRelease(page, name);
    await expectMember(page, 'SE capacity', 'SE', '8', '75%');
    await expectMember(page, 'QA capacity', 'QA', '2', '100%');
    await expect(memberRow(page, 'QA 1')).toHaveCount(0);
    await expectCapacity(page, 6, 4, 4, 25);
  });

  test('B04 - user sees invalid planning inputs rejected without losing the last valid forecast', async ({ page }) => {
    await newDraft(page, ownName('B04'));
    await scopeField(page).fill('0');
    await scopeField(page).press('Tab');
    await expect(page.getByText('Release scope must be greater than zero.', { exact: true })).toBeVisible();
    await expectBlocked(page);
    await expectForecast(page, [12, 10, 8], [9, 10, 13]);
    await setScope(page, 100);
    await expect(establishButton(page)).toBeEnabled();

    await historicalTab(page).click();
    const qaDays = page.getByLabel('Historical QA effective days', { exact: true });
    await qaDays.fill('0');
    await qaDays.press('Tab');
    await expect(page.getByText('Historical QA effective days must be greater than zero.', { exact: true })).toBeVisible();
    await planningTab(page).click();
    await expectBlocked(page);
    await expectForecast(page, [12, 10, 8], [9, 10, 13]);
    await setHistory(page, [100, 100, 50]);
    await expect(establishButton(page)).toBeEnabled();

    await memberButton(page, 'SE capacity', 'Edit').click();
    await page.getByLabel('Productivity percent 1', { exact: true }).fill('101');
    await expect(page.getByText('Productivity must be between 0% and 100%.', { exact: true })).toBeVisible();
    await expectBlocked(page);
    await expectForecast(page, [12, 10, 8], [9, 10, 13]);
    await memberButton(page, 'SE capacity', 'Apply changes for').click();
    await expect(page.getByText('Correct invalid values before applying.', { exact: true })).toBeVisible();
    await memberButton(page, 'SE capacity', 'Cancel edits for').click();
    await expect(establishButton(page)).toBeEnabled();
    await expectForecast(page, [12, 10, 8], [9, 10, 13]);
  });

  test('B05 - user establishes BL directly and sees the automatically saved forecast', async ({ page }) => {
    const name = ownName('B05');
    await newDraft(page, name);
    await expectForecast(page, [12, 10, 8], [9, 10, 13]);
    await establish(page);
    await expectForecast(page, [12, 10, 8], [9, 10, 13], true);
    await management(page);
    const card = scopeCard(page, name);
    await expect(card).toHaveCount(1);
    await expect(card.getByText('Established BL', { exact: true })).toBeVisible();
    await expect(card.getByText('100 SP', { exact: true })).toBeVisible();
    await expect(card.getByText('Sprint 10', { exact: true })).toBeVisible();
  });

  test('B06 - established BL stays frozen while the current plan is editable and persists', async ({ page }) => {
    const name = ownName('B06');
    await newDraft(page, name, 120);
    await editMember(page, 'SE capacity', 1, 8, 100);
    await expectForecast(page, [9.6, 8, 6.4], [13, 15, 19]);
    await establish(page);
    await management(page);
    await page.reload();
    await openRelease(page, name);
    await expect(page.getByText('Baseline established · Inputs locked', { exact: true })).toBeVisible();
    const openConfig = () => page.getByRole('region', { name: 'BL release configuration', exact: true })
      .getByText('Release Configuration', { exact: true }).click();
    const currentScope = page.getByLabel('Current release scope (SP)', { exact: true });
    const saveCurrent = page.getByRole('button', { name: 'Save Changes', exact: true });
    await openConfig();
    await expect(nameField(page)).toHaveValue(name);
    await expect(nameField(page)).toBeDisabled();
    await expect(currentScope).toHaveValue('120');
    await expect(currentScope).toBeEnabled();
    await expect(variationField(page)).toHaveValue('20');
    await expect(variationField(page)).toBeEnabled();
    await expectHistory(page, [100, 100, 50], true);
    await expectMember(page, 'SE capacity', 'SE', '8', '100%');
    await expectMember(page, 'QA capacity', 'QA', '5', '100%');
    await expect(saveButton(page)).toHaveCount(0);
    await expect(establishButton(page)).toHaveCount(0);
    await expect(saveCurrent).toBeDisabled();
    await expectForecast(page, [9.6, 8, 6.4], [13, 15, 19], true);
    const chart = page.locator('.psp-chart-pane');
    const legend = chart.locator('.recharts-legend-wrapper');
    const blToggle = chart.getByLabel('Show BL optimistic and pessimistic', { exact: true });
    const cfToggle = chart.getByLabel('Show CF optimistic and pessimistic', { exact: true });
    await expect(blToggle).not.toBeChecked();
    await expect(cfToggle).not.toBeChecked();
    await expect(legend.getByText('BL Realistic', { exact: true })).toBeVisible();
    await expect(legend.getByText('CF Realistic', { exact: true })).toBeVisible();
    await expect(legend.getByText('BL Optimistic', { exact: true })).toHaveCount(0);
    await expect(legend.getByText('CF Optimistic', { exact: true })).toHaveCount(0);
    await blToggle.check();
    await expect(legend.getByText('BL Optimistic', { exact: true })).toBeVisible();
    await expect(legend.getByText('BL Pessimistic', { exact: true })).toBeVisible();
    await expect(legend.getByText('CF Pessimistic', { exact: true })).toHaveCount(0);
    await cfToggle.check();
    await expect(legend.getByText('CF Optimistic', { exact: true })).toBeVisible();
    await expect(legend.getByText('CF Pessimistic', { exact: true })).toBeVisible();
    await blToggle.uncheck();
    await expect(legend.getByText('BL Optimistic', { exact: true })).toHaveCount(0);
    await expect(legend.getByText('CF Optimistic', { exact: true })).toBeVisible();
    await cfToggle.uncheck();
    await expect(saveCurrent).toBeDisabled();

    // Invalid and unapplied values cannot be saved.
    await currentScope.fill('0');
    await currentScope.press('Tab');
    await expect(saveCurrent).toBeDisabled();
    await currentScope.fill('150');
    await currentScope.press('Tab');
    await setVariation(page, 10);
    await memberButton(page, 'QA capacity', 'Edit').click();
    await expect(saveCurrent).toBeDisabled();
    await page.getByLabel('Available days per sprint 2', { exact: true }).fill('3');
    await memberButton(page, 'QA capacity', 'Apply changes for').click();
    await expectMember(page, 'QA capacity', 'QA', '3', '100%');
    await page.getByRole('button', { name: '+ Add SE', exact: true }).click();
    await expectMember(page, 'SE 1', 'SE', '0', '100%');
    await confirmAction(page, () => memberButton(page, 'SE 1', 'Remove').click(),
      'Remove SE 1 from future capacity?', true);
    await expect(memberRow(page, 'SE 1')).toHaveCount(0);
    await expectCapacity(page, 8, 6, 6, 25);
    await expect(legend.getByText('BL scope', { exact: true })).toBeVisible();
    await expect(legend.getByText('Current scope', { exact: true })).toBeVisible();
    // Use the labelled div below the BL completion rows, independent of chart visibility.
    const cf = page.locator('[aria-label="Current Forecast scenarios"]');
    await expect(cf.getByText('CF Realistic', { exact: true }).locator('..').getByText('Sprint 25', { exact: true })).toBeVisible();
    await expectForecast(page, [9.6, 8, 6.4], [13, 15, 19], true);
    await expect(page.getByLabel('Completed story points for next sprint')).toBeDisabled();
    await expect(saveCurrent).toBeEnabled();
    await saveCurrent.click();
    await expect(page.getByText('All current plan changes saved', { exact: true })).toBeVisible(cloudWait);
    await expect(managementButton(page)).toBeEnabled(cloudWait);
    await management(page);
    await openRelease(page, name);
    await openConfig();
    await expect(currentScope).toHaveValue('150');
    await expect(variationField(page)).toHaveValue('10');
    await expectMember(page, 'QA capacity', 'QA', '3', '100%');
    await expectForecast(page, [9.6, 8, 6.4], [13, 15, 19], true);
    await expectCapacity(page, 8, 6, 6, 25);
    await expect(page.getByText('Established BL: 120 SP · ±20%')).toBeVisible();
    await currentScope.fill('180');
    await currentScope.press('Tab');
    await page.getByRole('button', { name: 'Discard Changes', exact: true }).click();
    await expect(currentScope).toHaveValue('150');
    await expect(saveCurrent).toBeDisabled();
  });

  test('B07 - planning density, contextual help and independent capacity collapse', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await newDraft(page, ownName('B07'));
    const capacity = page.getByRole('region', { name: 'BL future team capacity', exact: true });
    const impact = page.getByRole('region', { name: 'Delivery Impact', exact: true });
    const chart = page.locator('.psp-chart-pane');
    const title = capacity.getByText('Future SE/QA Capacity', { exact: true });
    await expect(capacityTable(page)).toBeVisible();
    await expect(chart).toBeVisible();
    const bounds = await Promise.all([capacity.boundingBox(), impact.boundingBox(), chart.boundingBox()]);
    expect(bounds.every(Boolean)).toBeTruthy();
    const [capacityBox, impactBox, chartBox] = bounds.map(box => box!);
    expect(chartBox.y - Math.max(capacityBox.y + capacityBox.height, impactBox.y + impactBox.height)).toBeLessThanOrEqual(30);

    await title.hover();
    await expect(page.getByRole('tooltip').filter({ hasText: 'ADS = Available days / sprint' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('tooltip').filter({ hasText: 'ADS = Available days / sprint' })).toBeHidden();
    await capacity.getByRole('button', { name: 'Collapse Future SE/QA Capacity' }).click();
    await expect(capacityTable(page)).toBeHidden();
    await expect(capacity.getByText(/Realistic velocity:/)).toBeVisible();
    await expect(chart).toBeVisible();
    await expect(impact).toBeVisible();
    await capacity.getByRole('button', { name: 'Expand Future SE/QA Capacity' }).click();
    await expect(capacityTable(page)).toBeVisible();
    await expectCapacity(page, 10, 10, 10, 10);
  });
});
