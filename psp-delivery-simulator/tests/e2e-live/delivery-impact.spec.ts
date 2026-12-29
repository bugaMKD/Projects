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

type ImpactForm = {
  title: string; category: 'risk' | 'dependency' | 'impediment';
  mechanism: 'throughput' | 'blockedScope'; start: number; end: number; value: number;
  notes?: string; url?: string;
};
const panel = (page: Page) => page.getByRole('region', { name: 'Delivery Impact', exact: true });
const addButton = (page: Page) => panel(page).getByRole('button', { name: '+ Add impact', exact: true });
const field = (page: Page, label: string) => panel(page).getByLabel(label, { exact: true });
const entries = (page: Page) => panel(page).locator('[aria-label="Delivery impact entries"]');
const impactRow = (page: Page, title: string) => entries(page).locator('.psp-impact-row')
  .filter({ has: page.getByText(title, { exact: true }) });
const included = (page: Page, title: string) => impactRow(page, title).getByRole('checkbox', {
  name: 'Include ' + title + ' in forecast', exact: true,
});
const archived = (page: Page) => panel(page).locator('[aria-label="Archived delivery impacts"]');
const archivedRow = (page: Page, title: string) => archived(page).locator('.psp-impact-row')
  .filter({ has: page.getByText(title, { exact: true }) });
const audit = (page: Page) => panel(page).locator('[aria-label="Delivery impact audit history"]');
const chart = (page: Page) => page.getByRole('heading', { name: 'Release burn-up', exact: true }).locator('../..');

async function waitImpactReady(page: Page) {
  await expect(addButton(page)).toBeEnabled(cloudWait);
  await expect(panel(page)).toHaveAttribute('aria-busy', 'false', cloudWait);
  await expect(managementButton(page)).toBeEnabled(cloudWait);
}

async function fillImpact(page: Page, data: ImpactForm) {
  await field(page, 'Impact description').fill(data.title);
  await field(page, 'Impact type').selectOption(data.category);
  await field(page, 'Impact mechanism').selectOption(data.mechanism);
  await field(page, 'Impact start boundary').fill(String(data.start));
  await field(page, 'Impact resolution boundary').fill(String(data.end));
  await field(page, 'Impact value').fill(String(data.value));
  await field(page, 'Impact notes').fill(data.notes ?? '');
  await field(page, 'Impact external link').fill(data.url ?? '');
}

async function addImpact(page: Page, data: ImpactForm) {
  await waitImpactReady(page);
  await expect(impactRow(page, data.title)).toHaveCount(0);
  await addButton(page).click();
  await fillImpact(page, data);
  await panel(page).getByRole('button', { name: 'Add delivery impact', exact: true }).click();
  await expect(impactRow(page, data.title)).toBeVisible(cloudWait);
  await expect(field(page, 'Impact description')).toHaveCount(0, cloudWait);
  await waitImpactReady(page);
  await expect(panel(page).getByRole('alert')).toHaveCount(0);
}

async function expectImpact(page: Page, title: string, details: string, resolved = false, isIncluded = true) {
  const row = impactRow(page, title);
  await expect(row).toHaveCount(1);
  await expect(row.getByText(details, { exact: true })).toBeVisible();
  await expect(row.getByText(resolved ? 'Resolved' : 'Unresolved', { exact: true })).toBeVisible();
  if (isIncluded) await expect(included(page, title)).toBeChecked();
  else await expect(included(page, title)).not.toBeChecked();
}

async function expectImpactForecast(page: Page, sprint: number) {
  const row = page.locator('[aria-label="Current Forecast scenarios"]').getByText('CF Realistic', { exact: true }).locator('..');
  await expect(row.getByText('Sprint ' + sprint, { exact: true })).toBeVisible(cloudWait);
  await expect(chart(page).getByText('CF Realistic', { exact: true })).toBeVisible();
  await expect(chart(page).getByText('Sim Realistic', { exact: true })).toHaveCount(0);
}

async function expectForecastWithoutImpacts(page: Page) {
  await expectImpactForecast(page,10);
  await expect(chart(page).getByText(/^CF includes \d+ delivery impact/)).toHaveCount(0);
}

async function expectOriginalBL(page: Page) {
  await expectForecast(page, [12, 10, 8], [9, 10, 13], true);
  await expect(page.getByText('Baseline established · Inputs locked', { exact: true })).toBeVisible();
}

async function more(page: Page, title: string) {
  const row = impactRow(page, title);
  const menu = row.locator('details');
  if (await menu.getAttribute('open') === null) {
    await row.getByLabel('More actions for ' + title, { exact: true }).click();
  }
}

async function setResolution(page: Page, title: string, resolve: boolean) {
  await more(page, title);
  await impactRow(page, title).getByRole('button', { name: resolve ? 'Mark resolved' : 'Mark unresolved', exact: true }).click();
  await expect(impactRow(page, title).getByText(resolve ? 'Resolved' : 'Unresolved', { exact: true })).toBeVisible(cloudWait);
  await waitImpactReady(page);
  const menu = impactRow(page, title).locator('details');
  if (await menu.getAttribute('open') !== null) {
    await impactRow(page, title).getByLabel('More actions for ' + title, { exact: true }).click();
  }
}

async function setInclusion(page: Page, title: string, value: boolean) {
  const checkbox = included(page, title);
  await expect(checkbox).toBeEnabled();
  await checkbox.click();
  if (value) await expect(checkbox).toBeChecked(cloudWait);
  else await expect(checkbox).not.toBeChecked(cloudWait);
  await waitImpactReady(page);
}

async function expectAuditVersion(page: Page, version: number, action: string) {
  const summary = audit(page).getByText('Version ' + version, { exact: true }).locator('..');
  await expect(summary).toContainText(' · ' + action + ' · ');
}

async function reopen(page: Page, name: string) {
  await management(page);
  await page.reload();
  await openRelease(page, name);
  await waitImpactReady(page);
}

test.describe('E2E 4.0 - delivery impact management (DEV)', () => {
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

  test('D01 - user creates risk dependency and impediment entries and reopens the saved register', async ({ page }) => {
    const name = ownName('D01');
    await newDraft(page, name);
    await establish(page);
    await addImpact(page, { title:'Supplier risk', category:'risk', mechanism:'throughput', start:0, end:1, value:20,
      notes:'Team-agreed assumption', url:'https://example.com/e2e-risk' });
    await addImpact(page, { title:'API dependency', category:'dependency', mechanism:'throughput', start:1, end:2, value:30 });
    await addImpact(page, { title:'Test impediment', category:'impediment', mechanism:'throughput', start:2, end:3, value:40 });
    await reopen(page, name);
    await expectImpact(page,'Supplier risk','Risk · 20% delivery affected · after S0 to S1');
    await expectImpact(page,'API dependency','Dependency · 30% delivery affected · after S1 to S2');
    await expectImpact(page,'Test impediment','Impediment · 40% delivery affected · after S2 to S3');
    await expect(panel(page).getByText('3 visible · 3 unresolved · 3 included in forecast', { exact:true })).toBeVisible();
    // Verify the link is persisted without navigating to a remote site.
    await expect(impactRow(page,'Supplier risk').getByRole('link',{name:'Open external item'}))
      .toHaveAttribute('href','https://example.com/e2e-risk');
    await impactRow(page,'Supplier risk').getByRole('button',{name:'Edit',exact:true}).click();
    await expect(field(page,'Impact notes')).toHaveValue('Team-agreed assumption');
    await panel(page).getByRole('button',{name:'Cancel',exact:true}).click();
    await expectOriginalBL(page);
  });

  test('D02 - user edits an impact but invalid boundaries and values cannot overwrite it', async ({ page }) => {
    const name = ownName('D02');
    await newDraft(page,name);
    await establish(page);
    await addImpact(page,{title:'Dependency original',category:'dependency',mechanism:'throughput',start:1,end:3,value:25});
    await impactRow(page,'Dependency original').getByRole('button',{name:'Edit',exact:true}).click();
    const save = panel(page).getByRole('button',{name:'Save changes',exact:true});
    await field(page,'Impact resolution boundary').fill('1');
    await save.click();
    await expect(panel(page).getByRole('alert')).toHaveText('Impact start and resolution must be valid sprint boundaries (resolution after start).');
    await expectImpact(page,'Dependency original','Dependency · 25% delivery affected · after S1 to S3');
    await field(page,'Impact resolution boundary').fill('4');
    await field(page,'Impact value').fill('101');
    await save.click();
    await expect(panel(page).getByRole('alert')).toHaveText('Delivery Impact must be between 0 and 100%.');
    await expectImpact(page,'Dependency original','Dependency · 25% delivery affected · after S1 to S3');
    await field(page,'Impact mechanism').selectOption('blockedScope');
    await save.click();
    await expect(panel(page).getByRole('alert')).toHaveText('Blocked scope cannot exceed the release scope.');
    await fillImpact(page,{title:'Dependency updated',category:'dependency',mechanism:'throughput',start:1,end:4,value:50,notes:'Revised agreement'});
    await save.click();
    await expect(impactRow(page,'Dependency updated')).toBeVisible(cloudWait);
    await expect(field(page,'Impact description')).toHaveCount(0,cloudWait);
    await waitImpactReady(page);
    await reopen(page,name);
    await expect(impactRow(page,'Dependency original')).toHaveCount(0);
    await expectImpact(page,'Dependency updated','Dependency · 50% delivery affected · after S1 to S4');
    await impactRow(page,'Dependency updated').getByRole('button',{name:'History',exact:true}).click();
    await expectAuditVersion(page,2,'updated');
    await expectAuditVersion(page,1,'created');
    await expect(audit(page).locator('summary')).toHaveCount(2);
    await expectOriginalBL(page);
  });

  test('D03 - user sees throughput impacts delay CF without changing original BL', async ({ page }) => {
    await newDraft(page,ownName('D03'));
    await establish(page);
    await expectForecastWithoutImpacts(page);
    // 50% impact over three sprint equivalents loses 15 SP at 10 SP/sprint.
    // 100 + 15 = 115; ceil(115/10) = sprint 12.
    await addImpact(page,{title:'Reduced throughput',category:'risk',mechanism:'throughput',start:0.5,end:3.5,value:50});
    await expectImpactForecast(page,12);
    await expectOriginalBL(page);
    const all = chart(page).getByLabel('Show CF optimistic and pessimistic',{exact:true});
    await all.check();
    await expect(chart(page).getByText('CF Optimistic',{exact:true})).toBeVisible();
    await expect(chart(page).getByText('CF Pessimistic',{exact:true})).toBeVisible();
    await all.uncheck();
    await expect(chart(page).getByText('CF Optimistic',{exact:true})).toHaveCount(0);
    await expect(chart(page).getByText('CF Pessimistic',{exact:true})).toHaveCount(0);
    // Overlapping throughput inputs must require team agreement, never silently sum.
    await addImpact(page,{title:'Overlapping throughput',category:'impediment',mechanism:'throughput',start:2,end:4,value:20});
    await expect(chart(page).getByRole('alert')).toHaveText('Current Forecast unavailable: Overlapping impact periods: agree an effective combined percentage for the overlap.');
    await setInclusion(page,'Overlapping throughput',false);
    await expectImpactForecast(page,12);
    await expectOriginalBL(page);
  });

  test('D04 - blocked scope delays completion until the dependency is released', async ({ page }) => {
    const name = ownName('D04');
    await newDraft(page,name);
    await establish(page);
    // 80 blocked SP leaves 20 available; finish available scope by S2,
    // then wait until end S5. Remaining 80 SP take 8 sprints => S13.
    await addImpact(page,{title:'Blocked scope dependency',category:'dependency',mechanism:'blockedScope',start:0,end:5,value:80});
    await expectImpact(page,'Blocked scope dependency','Dependency · 80 SP blocked · after S0 to S5');
    await expectImpactForecast(page,13);
    await expectOriginalBL(page);
    await impactRow(page,'Blocked scope dependency').getByRole('button',{name:'Edit',exact:true}).click();
    await field(page,'Impact resolution boundary').fill('2');
    await panel(page).getByRole('button',{name:'Save changes',exact:true}).click();
    await expectImpact(page,'Blocked scope dependency','Dependency · 80 SP blocked · after S0 to S2');
    await expect(field(page,'Impact description')).toHaveCount(0,cloudWait);
    await waitImpactReady(page);
    // Resolution at end S2 eliminates waiting; original finish is S10.
    await expectImpactForecast(page,10);
    await reopen(page,name);
    await expectImpactForecast(page,10);
    await expectOriginalBL(page);
  });

  test('D05 - resolution and inclusion are independently saved and affect the simulation as intended', async ({ page }) => {
    const name = ownName('D05');
    await newDraft(page,name);
    await establish(page);
    await addImpact(page,{title:'Status independence',category:'impediment',mechanism:'throughput',start:0,end:4,value:50});
    await expectImpactForecast(page,12);
    await setResolution(page,'Status independence',true);
    await expectImpact(page,'Status independence','Impediment · 50% delivery affected · after S0 to S4',true,true);
    await expectImpactForecast(page,12); // Resolution flag alone never changes inclusion.
    await setInclusion(page,'Status independence',false);
    await expectForecastWithoutImpacts(page);
    await setResolution(page,'Status independence',false);
    await expectImpact(page,'Status independence','Impediment · 50% delivery affected · after S0 to S4',false,false);
    await expectForecastWithoutImpacts(page);
    await reopen(page,name);
    await expectImpact(page,'Status independence','Impediment · 50% delivery affected · after S0 to S4',false,false);
    await setInclusion(page,'Status independence',true);
    await expectImpactForecast(page,12);
    await expectOriginalBL(page);
  });

  test('D06 - archiving and restoring keeps audit snapshots and independent flags intact', async ({ page }) => {
    const name = ownName('D06');
    const title = 'Audited risk';
    await newDraft(page,name);
    await establish(page);
    await addImpact(page,{title,category:'risk',mechanism:'throughput',start:0,end:4,value:50,notes:'Original assumption'});
    await expectImpactForecast(page,12);
    await impactRow(page,title).getByRole('button',{name:'Edit',exact:true}).click();
    await field(page,'Impact value').fill('25');
    await field(page,'Impact notes').fill('Revised assumption');
    await panel(page).getByLabel('Unresolved (isActive)',{exact:true}).uncheck();
    await panel(page).getByRole('button',{name:'Save changes',exact:true}).click();
    await expectImpact(page,title,'Risk · 25% delivery affected · after S0 to S4',true,true);
    await expect(field(page,'Impact description')).toHaveCount(0,cloudWait);
    await waitImpactReady(page);
    await expectImpactForecast(page,11);
    await more(page,title);
    await confirmAction(page,()=>impactRow(page,title).getByRole('button',{name:'Remove impact '+title,exact:true}).click(),
      'Archive "'+title+'"? Its audit history will be retained.',true);
    await expect(impactRow(page,title)).toHaveCount(0,cloudWait);
    await waitImpactReady(page);
    await expectForecastWithoutImpacts(page);
    await panel(page).getByRole('button',{name:'Show archived (1)',exact:true}).click();
    await expect(archivedRow(page,title)).toBeVisible();
    await archivedRow(page,title).getByRole('button',{name:'History',exact:true}).click();
    await expectAuditVersion(page,3,'deleted');
    await archivedRow(page,title).getByRole('button',{name:'Unarchive impact '+title,exact:true}).click();
    await expectImpact(page,title,'Risk · 25% delivery affected · after S0 to S4',true,true);
    await waitImpactReady(page);
    await expectImpactForecast(page,11);
    await reopen(page,name);
    await expectImpact(page,title,'Risk · 25% delivery affected · after S0 to S4',true,true);
    await impactRow(page,title).getByRole('button',{name:'History',exact:true}).click();
    await expect(audit(page).locator('summary')).toHaveCount(4);
    for (const [version,action] of [[4,'restored'],[3,'deleted'],[2,'updated'],[1,'created']] as const) {
      await expectAuditVersion(page,version,action);
      await expect(audit(page).locator('summary').nth(4-version)).toContainText('Version '+version);
    }
    for (const version of [1,2]) await audit(page).getByText('Version '+version,{exact:true}).click();
    const v1 = audit(page).getByText('Version 1',{exact:true}).locator('../..');
    const v2 = audit(page).getByText('Version 2',{exact:true}).locator('../..');
    await expect(v1.getByText('50% delivery affected',{exact:true})).toBeVisible();
    await expect(v1.getByText('Notes: Original assumption',{exact:true})).toBeVisible();
    await expect(v2.getByText('25% delivery affected',{exact:true})).toBeVisible();
    await expect(v2.getByText('Notes: Revised assumption',{exact:true})).toBeVisible();
    await expectOriginalBL(page);
  });

  test('D07 - current scope controls blocked impacts; scope reduction flags a conflict until excluded', async ({ page }) => {
    const name=ownName('D07');
    await newDraft(page,name);
    await establish(page);
    const scope=page.getByLabel('Current release scope (SP)',{exact:true});
    if (!(await scope.isVisible())) await page.getByRole('region',{name:'BL release configuration',exact:true})
      .getByText('Release Configuration',{exact:true}).click();
    await scope.fill('150');
    await scope.press('Tab');
    await expect(addButton(page)).toBeDisabled(); // independent impact save must use saved plan
    const saveCurrent=page.getByRole('region',{name:'Capacity impact summary',exact:true}).getByRole('button',{name:'Save Changes',exact:true});
    await saveCurrent.click();
    await expect(page.getByText('All current plan changes saved',{exact:true})).toBeVisible(cloudWait);
    await addImpact(page,{title:'Current scope dependency',category:'dependency',mechanism:'blockedScope',start:0,end:4,value:120});
    // 30 SP available by S3, 120 SP released after S4 = finish S16.
    await expectImpactForecast(page,16);
    await expectOriginalBL(page);
    await scope.fill('100');
    await scope.press('Tab');
    await saveCurrent.click();
    await expect(page.getByText('All current plan changes saved',{exact:true})).toBeVisible(cloudWait);
    await expect(chart(page).getByRole('alert')).toHaveText('Current Forecast unavailable: Blocked scope exceeds the current release scope. Edit or exclude the impact before forecasting.');
    await expectImpact(page,'Current scope dependency','Dependency · 120 SP blocked · after S0 to S4');
    await setInclusion(page,'Current scope dependency',false);
    await expectForecastWithoutImpacts(page);
    await reopen(page,name);
    await expectForecastWithoutImpacts(page);
    await expectOriginalBL(page);
  });

  test('D08 - included draft impacts establish the BL; later inclusion changes only CF', async ({ page }) => {
    const name=ownName('D08');
    await newDraft(page,name);
    await page.getByRole('button',{name:'Save Draft',exact:true}).click();
    await expect(page.getByText('All draft changes saved',{exact:true})).toBeVisible(cloudWait);
    await waitImpactReady(page);
    await expectForecast(page,[12,10,8],[9,10,13]);
    await addImpact(page,{title:'Known delivery delay',category:'risk',mechanism:'throughput',start:0.5,end:3.5,value:50});
    await expectForecast(page,[12,10,8],[10,12,14]);
    await expect(chart(page).getByText('Sim Realistic',{exact:true})).toHaveCount(0);
    await setInclusion(page,'Known delivery delay',false);
    await expectForecast(page,[12,10,8],[9,10,13]);
    await setInclusion(page,'Known delivery delay',true);
    await expectForecast(page,[12,10,8],[10,12,14]);
    await establish(page);
    await expectForecast(page,[12,10,8],[10,12,14],true);
    await expectImpactForecast(page,12);
    await setInclusion(page,'Known delivery delay',false);
    await expectImpactForecast(page,10);
    await expectForecast(page,[12,10,8],[10,12,14],true);
    await reopen(page,name);
    await expectImpactForecast(page,10);
    await expectForecast(page,[12,10,8],[10,12,14],true);
    await page.getByText('BL delivery impacts: 1',{exact:true}).click();
    await expect(page.getByText('Known delivery delay · 50% affected · after S0.5–S3.5',{exact:true})).toBeVisible();
  });
});
