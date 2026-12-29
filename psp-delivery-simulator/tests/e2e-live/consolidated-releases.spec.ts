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
  await showIndividual(page);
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

const releaseType = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const consolidatedList = (page: Page) => page.getByRole('region', { name: 'Consolidated Release Management', exact: true });
const consolidatedCard = (page: Page, name: string) => consolidatedList(page).getByRole('article').filter({
  has: page.getByRole('heading', { name, exact: true }),
});
const createButton = (page: Page) => consolidatedList(page).getByRole('button', { name: '+ New Consolidated Release', exact: true });
const config = (page: Page) => page.getByRole('region', { name: 'Consolidated Release Configuration', exact: true });
const configName = (page: Page) => config(page).getByLabel('Consolidated release name', { exact: true });
const saveConfig = (page: Page) => config(page).getByRole('button', { name: 'Save Consolidated Release', exact: true });
const overview = (page: Page) => page.getByRole('region', { name: 'Consolidated Release Workspace', exact: true });
const metrics = (page: Page) => overview(page).locator('[aria-label="Consolidated delivery metrics"]');
const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Consolidated workspace tabs' }).getByRole('button', { name, exact: true });
const back = (page: Page) => page.getByRole('button', { name: 'Back to Release Management', exact: true });
const deliveryTable = (page: Page) => overview(page).getByRole('region', { name: 'Consolidated delivery table' }).getByRole('table');

async function showConsolidated(page: Page) {
  await expect(page.getByRole('heading', { name: 'Release Management', exact: true })).toBeVisible(cloudWait);
  await releaseType(page, 'Consolidated Releases').click();
  await expect(consolidatedList(page)).toBeVisible(cloudWait);
  await expect(consolidatedList(page).getByRole('status')).toHaveCount(0, cloudWait);
  await expect(consolidatedList(page).getByRole('alert')).toHaveCount(0);
}

async function showIndividual(page: Page) {
  await expect(page.getByRole('heading', { name: 'Release Management', exact: true })).toBeVisible(cloudWait);
  await releaseType(page, 'Individual Releases').click();
  await readyManagement(page);
}

async function createSource(page: Page, name: string, scope: number, actuals: number[] = []) {
  await newDraft(page, name, scope);
  await establish(page);
  for (let index = 0; index < actuals.length; index++) await recordActual(page, index + 1, actuals[index], 10, 5);
  await management(page);
}

async function createConsolidated(page: Page, name: string, sources: string[], verifyMinimum = false) {
  await showConsolidated(page);
  await expect(consolidatedCard(page, name)).toHaveCount(0);
  await createButton(page).click();
  await configName(page).fill(name);
  await config(page).getByRole('checkbox', { name: sources[0], exact: true }).check();
  if (verifyMinimum) await expect(saveConfig(page)).toBeDisabled();
  for (const source of sources.slice(1)) await config(page).getByRole('checkbox', { name: source, exact: true }).check();
  await expect(config(page).getByText(new RegExp('^Selected ' + sources.length + ' ·'))).toBeVisible();
  await saveConfig(page).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible(cloudWait);
  await expect(config(page)).toHaveCount(0, cloudWait);
  await expect(overview(page)).toBeVisible(cloudWait);
}

async function openConsolidated(page: Page, name: string) {
  await showConsolidated(page);
  const card = consolidatedCard(page, name);
  await expect(card).toHaveCount(1, cloudWait);
  await card.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible(cloudWait);
  await expect(overview(page)).toBeVisible(cloudWait);
}

async function expectMetric(page: Page, label: string, value: string) {
  const item = metrics(page).getByText(label, { exact: true }).locator('..');
  await expect(item.getByText(value, { exact: true })).toBeVisible(cloudWait);
}
async function expectOutlook(page: Page, scope: number, actual: number, count: number, finish: number, cfFinish = finish) {
  await expectMetric(page, 'Total scope', scope + ' SP');
  await expectMetric(page, 'Actual delivered', actual + ' SP');
  await expectMetric(page, 'Remaining', (scope - actual) + ' SP');
  await expectMetric(page, 'Completed sprints', String(count));
  await expectMetric(page, 'BL realistic completion', 'Sprint ' + finish);
  await expectMetric(page, 'CF realistic completion', 'Sprint ' + cfFinish);
  await expect(overview(page).getByRole('alert')).toHaveCount(0);
}
async function showTable(page: Page) {
  await overview(page).getByRole('button', { name: 'Table View', exact: true }).click();
  await expect(deliveryTable(page)).toBeVisible(cloudWait);
}
async function expectTableRow(page: Page, sprint: string, values: string[]) {
  const row = deliveryTable(page).getByRole('row').filter({ has: page.getByRole('cell', { name: sprint, exact: true }) });
  await expect(row).toHaveCount(1);
  await expect(row.getByRole('cell')).toHaveText([sprint, ...values]);
}
async function expectBreakdown(page: Page, name: string, values: string[]) {
  const row = overview(page).getByRole('row').filter({ has: page.getByRole('cell', { name, exact: true }) });
  await expect(row.getByRole('cell')).toHaveText([name, ...values]);
}
async function deleteConsolidated(page: Page, name: string) {
  const card = consolidatedCard(page, name);
  await expect(card).toHaveCount(1, cloudWait);
  await confirmAction(page, () => card.getByRole('button', { name: 'Delete', exact: true }).click(),
    'Delete consolidated release "' + name + '"? Its individual releases will remain unchanged.', true);
  await expect(card).toHaveCount(0, cloudWait);
  await expect(consolidatedList(page).getByRole('alert')).toHaveCount(0);
}

const shared = (page: Page) => page.getByRole('region', { name: 'Shared delivery impacts', exact: true });
const register = (page: Page) => page.getByRole('region', { name: 'Combined impact register', exact: true });
const sharedNew = (page: Page) => shared(page).getByRole('button', { name: '+ Shared impact', exact: true });
const sharedEditor = (page: Page) => shared(page).locator('[aria-label="Shared Impact Editor"]');
async function openImpacts(page: Page) {
  await tab(page, 'Delivery Impacts').click();
  await expect(sharedNew(page)).toBeEnabled(cloudWait);
}
async function expectSharedRows(page: Page, title: string, names: string[], effect: string, status = 'Unresolved · Included') {
  const rows = register(page).getByRole('row').filter({ has: page.getByRole('cell', { name: title, exact: true }) });
  await expect(rows).toHaveCount(names.length, cloudWait);
  for (const name of names) {
    const row = rows.filter({ has: page.getByRole('cell', { name, exact: true }) });
    await expect(row.getByRole('cell', { name: effect, exact: true })).toBeVisible();
    await expect(row.getByRole('cell', { name: status, exact: true })).toBeVisible();
  }
}

test.describe('E2E 5.0 - consolidated releases (DEV)', () => {
  // Per-test state; the existing live config uses fresh contexts and one worker.
  let names: string[];
  let joints: string[];
  let prefix: string;
  let gate: Awaited<ReturnType<typeof installLiveNetwork>> | undefined;
  function ownName(suffix: string) {
    const name = prefix + ' ' + suffix;
    names.push(name);
    return name;
  }

  function ownJoint(suffix: string) {
    const name = prefix + ' ' + suffix + ' consolidated';
    joints.push(name);
    return name;
  }

  test.beforeEach(async ({ context, page }) => {
    test.setTimeout(180_000);
    names = [];
    joints = [];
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
    // Delete only exact test-owned names, consolidated parents before individual sources.
    try {
      if (names?.length) {
        if (!page.isClosed()) {
          await expect(page.getByText('Cloud operation in progress…', { exact: true })).toBeHidden(cloudWait);
          if (await back(page).count()) await expect(back(page)).toBeEnabled(cloudWait);
          const refreshImpacts = page.getByRole('button', { name: 'Refresh impacts', exact: true });
          if (await refreshImpacts.count()) await expect(refreshImpacts).toBeEnabled(cloudWait);
        }
        const cleanup = await context.newPage();
        try {
          await cleanup.goto('/');
          await readyManagement(cleanup);
          if (joints.length) {
            await showConsolidated(cleanup);
            for (const name of [...joints].reverse()) {
              const count = await consolidatedCard(cleanup,name).count();
              if (count > 1) throw new Error('Cleanup refused ambiguous consolidated release: ' + name);
              if (count === 1) await deleteConsolidated(cleanup,name);
            }
            await showIndividual(cleanup);
          }
          for (const name of [...names].reverse()) {
            const count = await scopeCard(cleanup,name).count();
            if (count > 1) throw new Error('Cleanup refused ambiguous release: ' + name);
            if (count === 1) await deleteDraft(cleanup,name);
          }
        } finally {
          await cleanup.close();
        }
      }
    } catch (error) {
      throw new Error('DEV cleanup not confirmed for test-owned names: ' + [...(joints ?? []), ...(names ?? [])].join(', '), { cause: error });
    } finally {
      if (gate) expect(gate.blocked, 'No denied destination, redirect or transport failure').toEqual([]);
    }
  });

  test('E01 - user creates a consolidated release from at least two explicitly selected releases', async ({ page }) => {
    const a = ownName('E01 A'), b = ownName('E01 B');
    await createSource(page, a, 60);
    await createSource(page, b, 100);
    const joint = ownJoint('E01');
    await createConsolidated(page, joint, [a,b], true);
    await expectOutlook(page, 160, 0, 0, 10);
    await back(page).click();
    await expect(consolidatedCard(page,joint)).toContainText(a + ' · ' + b, cloudWait);
    await expect(consolidatedCard(page,joint)).toContainText('2 individual releases');
  });

  test('E02 - user sees summed scope capacity and independent baseline curves in chart and table', async ({ page }) => {
    const a = ownName('E02 A'), b = ownName('E02 B');
    await createSource(page,a,60);
    await createSource(page,b,100);
    await createConsolidated(page,ownJoint('E02'),[a,b]);
    await expectOutlook(page,160,0,0,10);
    for (const [role,days] of [['SE',20],['QA',10]] as const) {
      for (const kind of ['available','effective']) {
        await expect(overview(page).getByText(role + ' ' + kind + ': ' + days + ' days/sprint',{exact:true})).toBeVisible();
      }
    }
    await expect(overview(page).getByRole('img',{name:'Consolidated delivery burn-up chart'})).toBeVisible();
    await expectBreakdown(page,a,['60','60','0','60','Sprint 6','Sprint 6','0']);
    await expectBreakdown(page,b,['100','100','0','100','Sprint 10','Sprint 10','0']);
    await showTable(page);
    await expectTableRow(page,'Start',['160','0','0','0']);
    await expectTableRow(page,'S6',['160','—','120','120']);
    // A is capped at 60 after S6; B continues at 10 SP/sprint.
    await expectTableRow(page,'S8',['160','—','140','140']);
    await expectTableRow(page,'S10',['160','—','160','160']);
    await overview(page).getByRole('checkbox',{name:'Show BL optimistic and pessimistic'}).check();
    await expectTableRow(page,'S5',['160','—','100','120','80','100']);
    await overview(page).getByRole('checkbox',{name:'Show CF optimistic and pessimistic'}).check();
    await expectTableRow(page,'S5',['160','—','100','120','80','100','120','80']);
    await overview(page).getByRole('checkbox',{name:'Show BL optimistic and pessimistic'}).uncheck();
    await expectTableRow(page,'S5',['160','—','100','100','120','80']);
    await overview(page).getByRole('button',{name:'Chart View',exact:true}).click();
    await expect(overview(page).getByRole('img',{name:'Consolidated delivery burn-up chart'})).toBeVisible();
  });

  test('E03 - user sees cumulative aligned actuals and an explicit error until missing sprints are recorded', async ({ page }) => {
    const a = ownName('E03 A'), b = ownName('E03 B');
    await createSource(page,a,60,[7,8]);
    await createSource(page,b,100,[5]);
    const joint = ownJoint('E03');
    await createConsolidated(page,joint,[a,b]);
    await expect(overview(page).getByRole('alert')).toContainText('Participating releases have different recorded sprint counts',cloudWait);
    await expect(metrics(page)).toHaveCount(0);
    await back(page).click();
    await showIndividual(page);
    await openRelease(page,b);
    await recordActual(page,2,0,10,5);
    await management(page);
    await openConsolidated(page,joint);
    await expectOutlook(page,160,20,2,10,12);
    await expectBreakdown(page,a,['60','60','15','45','Sprint 6','Sprint 7','2']);
    await expectBreakdown(page,b,['100','100','5','95','Sprint 10','Sprint 12','2']);
    await showTable(page);
    await expectTableRow(page,'S1',['160','12','20','—']);
    await expectTableRow(page,'S2',['160','20','40','20']);
    await expectTableRow(page,'S3',['160','—','60','40']);
  });

  test('E04 - user creates a shared impact and combined CF applies it once per owning release', async ({ page }) => {
    test.setTimeout(240_000);
    const a = ownName('E04 A'), b = ownName('E04 B');
    await createSource(page,a,100);
    await createSource(page,b,100);
    const joint = ownJoint('E04');
    await createConsolidated(page,joint,[a,b]);
    await expectOutlook(page,200,0,0,10);
    await openImpacts(page);
    await sharedNew(page).click();
    const editor = sharedEditor(page);
    for (const name of [a,b]) await expect(editor.getByRole('checkbox',{name,exact:true})).toBeChecked();
    await editor.getByLabel('Shared impact description',{exact:true}).fill('Shared supplier delay');
    await editor.getByRole('combobox', { name: /^Type\b/ })
      .selectOption('dependency');
    await editor.getByRole('combobox', { name: /^Mechanism\b/ })
      .selectOption('throughput');
    await editor.getByLabel('Shared start',{exact:true}).fill('0');
    await editor.getByLabel('Shared end',{exact:true}).fill('4');
    await editor.getByLabel('Shared value',{exact:true}).fill('50');
    await editor.getByRole('button',{name:'Save shared impact',exact:true}).click();
    await expect(editor).toHaveCount(0,cloudWait);
    await expect(sharedNew(page)).toBeEnabled(cloudWait);
    await expect(shared(page).getByText('Shared supplier delay',{exact:true})).toHaveCount(1);
    await expectSharedRows(page,'Shared supplier delay',[a,b],'50% affected');
    await tab(page,'Delivery Overview').click();
    await expectOutlook(page,200,0,0,10,12);
    await expect(overview(page).getByText('Simulated realistic completion:',{exact:false})).toHaveCount(0);
    await showTable(page);
    // Both teams lose 5 SP/sprint for four sprints, then resume 10 SP/sprint each.
    await expectTableRow(page,'S2',['200','—','40','20']);
    await expectTableRow(page,'S4',['200','—','80','40']);
    await expectTableRow(page,'S5',['200','—','100','60']);
    await expectTableRow(page,'S10',['200','—','200','160']);
    await expectTableRow(page,'S12',['200','—','200','200']);
    await overview(page).getByRole('button',{name:'Chart View',exact:true}).click();
    await expect(overview(page).getByRole('img',{name:'Consolidated delivery burn-up chart'})).toBeVisible();
    await openImpacts(page);
    const include = shared(page).getByRole('checkbox',{name:'Include shared impact Shared supplier delay in forecast',exact:true});
    await expect(include).toBeChecked(cloudWait);
    await include.click();
    await expectSharedRows(page,'Shared supplier delay',[a,b],'50% affected','Unresolved · Excluded');
    await expect(include).not.toBeChecked(cloudWait);
    await expect(tab(page,'Delivery Overview')).toBeEnabled(cloudWait);
    await tab(page,'Delivery Overview').click();
    await expectOutlook(page,200,0,0,10,10);
    await showTable(page);
    await expectTableRow(page,'S4',['200','—','80','80']);
    await openImpacts(page);
    await expect(include).not.toBeChecked(cloudWait);
    await include.click();
    await expectSharedRows(page,'Shared supplier delay',[a,b],'50% affected');
    await expect(tab(page,'Delivery Overview')).toBeEnabled(cloudWait);
    await tab(page,'Delivery Overview').click();
    await expectOutlook(page,200,0,0,10,12);
    await showTable(page);
    await expectTableRow(page,'S4',['200','—','80','40']);

    // Toggle directly in the overview, without switching tabs or losing Table View.
    const quick = overview(page).getByRole('complementary',{name:'Consolidated forecast impacts'});
    const quickInclude = quick.getByRole('checkbox',{name:'Include Shared supplier delay in consolidated forecast',exact:true});
    await expect(quickInclude).toHaveCount(1);
    await expect(quickInclude).toBeChecked();
    await quickInclude.click();
    await expect(quickInclude).not.toBeChecked(cloudWait);
    await expectOutlook(page,200,0,0,10,10);
    await expectTableRow(page,'S4',['200','—','80','80']);
    await quickInclude.click();
    await expect(quickInclude).toBeChecked(cloudWait);
    await expectOutlook(page,200,0,0,10,12);
    await expectTableRow(page,'S4',['200','—','80','40']);
    await overview(page).getByRole('button',{name:'Hide impacts (1)',exact:true}).click();
    await expect(quick).toHaveCount(0);
    await overview(page).getByRole('button',{name:'Show impacts (1)',exact:true}).click();
    await expect(quickInclude).toBeChecked();
    await openImpacts(page);
    await expectSharedRows(page,'Shared supplier delay',[a,b],'50% affected');

  });

  test('E05 - user saves a correction in an individual release and reopening reflects the changed actuals', async ({ page }) => {
    const a = ownName('E05 A'), b = ownName('E05 B');
    await createSource(page,a,60,[7]);
    await createSource(page,b,100,[5]);
    const joint = ownJoint('E05');
    await createConsolidated(page,joint,[a,b]);
    await expectOutlook(page,160,12,1,10,11);
    await back(page).click();
    await showIndividual(page);
    await openRelease(page,a);
    await editActual(page,1,11,10,5);
    await applyPreview(page,1);
    await savePreview(page);
    await management(page);
    await openConsolidated(page,joint);
    await expectOutlook(page,160,16,1,10,11);
    await expectBreakdown(page,a,['60','60','11','49','Sprint 6','Sprint 6','1']);
    await expectBreakdown(page,b,['100','100','5','95','Sprint 10','Sprint 11','1']);
    await showTable(page);
    await expectTableRow(page,'S1',['160','16','20','16']);
    await overview(page).getByRole('button',{name:'Refresh outlook',exact:true}).click();
    await expectOutlook(page,160,16,1,10,11);
  });

  test('E06 - user edits consolidated membership and name and saved configuration survives reload', async ({ page }) => {
    const a = ownName('E06 A'), b = ownName('E06 B'), c = ownName('E06 C');
    await createSource(page,a,60);
    await createSource(page,b,100);
    await createSource(page,c,80);
    const joint = ownJoint('E06 original'), renamed = ownJoint('E06 renamed');
    await createConsolidated(page,joint,[a,b]);
    await expectOutlook(page,160,0,0,10);
    await tab(page,'Configuration').click();
    await configName(page).fill(renamed);
    await config(page).getByRole('checkbox',{name:b,exact:true}).uncheck();
    await expect(saveConfig(page)).toBeDisabled();
    await config(page).getByRole('checkbox',{name:c,exact:true}).check();
    await saveConfig(page).click();
    await expect(page.getByRole('heading',{name:renamed,exact:true})).toBeVisible(cloudWait);
    await expectOutlook(page,140,0,0,8);
    await back(page).click();
    await page.reload();
    await readyManagement(page);
    await showConsolidated(page);
    await expect(consolidatedCard(page,joint)).toHaveCount(0);
    await openConsolidated(page,renamed);
    await expectOutlook(page,140,0,0,8);
    await tab(page,'Configuration').click();
    await expect(configName(page)).toHaveValue(renamed);
    for (const name of [a,c]) await expect(config(page).getByRole('checkbox',{name,exact:true})).toBeChecked();
    await expect(config(page).getByRole('checkbox',{name:b,exact:true})).not.toBeChecked();
  });

  test('E07 - user deletes only the consolidated release while source baselines and actuals remain intact', async ({ page }) => {
    const a = ownName('E07 A'), b = ownName('E07 B');
    await createSource(page,a,60,[7]);
    await createSource(page,b,100,[5]);
    const joint = ownJoint('E07');
    await createConsolidated(page,joint,[a,b]);
    await expectOutlook(page,160,12,1,10,11);
    await back(page).click();
    await deleteConsolidated(page,joint);
    await page.reload();
    await readyManagement(page);
    await showConsolidated(page);
    await expect(consolidatedCard(page,joint)).toHaveCount(0);
    await showIndividual(page);
    for (const [name,scope,points,finishes] of [[a,60,7,[5,6,8]],[b,100,5,[9,10,13]]] as const) {
      await openRelease(page,name);
      await expect(page.getByLabel('Current release scope (SP)',{exact:true})).toHaveValue(String(scope));
      await expectForecast(page,[12,10,8],finishes,true);
      await expect(sprintRow(page,1).getByRole('cell').nth(1)).toHaveText(points + ' SP');
      await management(page);
    }
  });
  test('E08 - saved current scope changes roll-up without rewriting BL', async ({ page }) => {
    const a=ownName('E08 A'), b=ownName('E08 B');
    await createSource(page,a,60);
    await createSource(page,b,100);
    const joint=ownJoint('E08');
    await createConsolidated(page,joint,[a,b]);
    await expectOutlook(page,160,0,0,10);
    await back(page).click();
    await showIndividual(page);
    await openRelease(page,a);
    const currentScope=page.getByLabel('Current release scope (SP)',{exact:true});
    if (!(await currentScope.isVisible())) await page.getByRole('region',{name:'BL release configuration',exact:true})
      .getByText('Release Configuration',{exact:true}).click();
    await currentScope.fill('140');
    await currentScope.press('Tab');
    await page.getByRole('region',{name:'Capacity impact summary',exact:true}).getByRole('button',{name:'Save Changes',exact:true}).click();
    await expect(page.getByText('All current plan changes saved',{exact:true})).toBeVisible(cloudWait);
    await management(page);
    await openConsolidated(page,joint);
    await expectOutlook(page,240,0,0,10,14);
    await expectMetric(page,'BL scope','160 SP');
    await expectBreakdown(page,a,['60','140','0','140','Sprint 6','Sprint 14','0']);
    await showTable(page);
    await expectTableRow(page,'S10',['160','240','—','160','200']);
    await expectTableRow(page,'S14',['160','240','—','160','240']);
  });

});
