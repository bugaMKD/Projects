import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildDeliveryImpactChart } from '../src/services/deliveryImpactChart.ts';

const base = () => ({
  chartData: Array.from({ length: 16 }, (_, sprintNumber) => ({
    sprintNumber, sprint: sprintNumber ? `S${sprintNumber}` : 'Start', scope: 100,
    optimistic: Math.min(100, sprintNumber * 12),
    realistic: Math.min(100, sprintNumber * 10),
    pessimistic: Math.min(100, sprintNumber * 8),
    actual: sprintNumber === 0 ? 0 : null,
  })),
  forecastStatus: 'forecastable',
  scenarioThroughputs: { optimistic: 12, realistic: 10, pessimistic: 8 },
});
const throughput = (id, start, end, pct) => ({
  id, title:'Risk '+id, category:'risk', mechanism:'throughput', start, end,
  deliveryAffectedPercent:pct, blockedStoryPoints:null, notes:'', externalUrl:null,
});
const blocked = (id, start, end, sp) => ({
  id, title:'Dependency '+id, category:'dependency', mechanism:'blockedScope', start, end,
  deliveryAffectedPercent:null, blockedStoryPoints:sp, notes:'', externalUrl:null,
});

test('no impacts leave original chart unchanged', () => {
  const original = base();
  const result = buildDeliveryImpactChart(original, 100, [], []);
  assert.equal(result.error, null);
  assert.equal(result.completionSprints, null);
  assert.deepEqual(result.chartData.map(p=>p.realistic),original.chartData.map(p=>p.realistic));
  assert.ok(result.chartData.every(p=>p.simulatedRealistic === null));
});

test('40% impact for S4-S5 affects simulated but not baseline throughput', () => {
  const original = base();
  const result = buildDeliveryImpactChart(original,100,[],[throughput('a',3,5,40)]);
  assert.equal(result.error,null);
  assert.equal(result.chartData[5].realistic, 50);
  assert.equal(result.chartData[5].simulatedRealistic,42);
  assert.ok(Math.abs(result.chartData[5].simulatedOptimistic-50.4) < 1e-8);
  assert.equal(result.completionSprints.realistic,11);
  assert.equal(original.chartData[5].realistic,50);
});

test('70 SP blocked makes line flat after unaffected 30 SP until resolution', () => {
  const result=buildDeliveryImpactChart(base(),100,[],[blocked('x',3,5,70)]);
  assert.equal(result.error,null);
  assert.equal(result.chartData[3].simulatedRealistic,30);
  assert.equal(result.chartData[4].simulatedRealistic,30);
  assert.equal(result.chartData[5].simulatedRealistic,30);
  assert.equal(result.chartData[6].simulatedRealistic,40);
});

test('recorded actuals stay untouched, simulation branches from Now', () => {
  const b=base();
  const actuals=[9,7,12];
  const result=buildDeliveryImpactChart(b,100,actuals,[throughput('a',3,5,40)]);
  assert.equal(result.chartData[2].simulatedRealistic,null);
  assert.equal(result.chartData[3].simulatedRealistic,28);
  assert.equal(result.chartData[4].simulatedRealistic,34);
  assert.equal(result.chartData[3].realistic,30);
});

test('overlapping percentages are never implicitly summed', () => {
  const result=buildDeliveryImpactChart(base(),100,[],[throughput('a',3,5,30),throughput('b',4,6,20)]);
  assert.match(result.error,/Overlapping impact periods/);
  assert.ok(result.chartData.every(p=>p.simulatedRealistic===null));
});

test('multiple blocked-scope entries require a combined assumption', () => {
  const result=buildDeliveryImpactChart(base(),100,[],[blocked('a',3,5,50),blocked('b',3,5,10)]);
  assert.match(result.error,/combined scope/);
});

test('Step 4 chart wiring preserves original lines and actuals', () => {
  const workspace=readFileSync(new URL('../src/ReleaseWorkspace.tsx',import.meta.url),'utf8');
  const panel=readFileSync(new URL('../src/components/DeliveryImpactPanel.tsx',import.meta.url),'utf8');
  assert.match(workspace,/buildDeliveryImpactChart\(/);
  assert.match(workspace,/established \? null : buildDeliveryImpactChart\(/);
  assert.match(workspace,/buildCurrentForecastDataset\(established, currentPlan, completedActuals, forecastImpactEntries\)/);
  assert.match(workspace,/data=\{chartData\}/);
  for (const name of ['BL Optimistic','BL Realistic','BL Pessimistic','Actual delivered','Sim Realistic','Sim Optimistic','Sim Pessimistic']) {
    assert.ok(workspace.includes(`name="${name}"`),`Missing ${name}`);
  }
  assert.match(panel,/onEntriesChange\?\.\(entries\)/);
});
