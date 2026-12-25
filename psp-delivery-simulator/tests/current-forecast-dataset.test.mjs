import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCurrentForecastDataset } from '../src/services/currentForecastDataset.ts';
import { buildReleaseChartDataset } from '../src/services/releaseChartData.ts';
import { establishBaseline } from '../src/models/EstablishedBaseline.ts';
import { createDraftRelease, establishRelease, getCurrentPlan, saveCurrentPlan, replaceReleaseActuals } from '../src/models/ReleaseRecord.ts';

const now = '2026-12-25T08:00:00.000Z';
const inputs = () => ({
  release: { releaseName: 'Alpha', scopeStoryPoints: 100, variationPercent: 20 },
  historical: { deliveredStoryPoints: 100, seEffectiveDays: 100, qaEffectiveDays: 50 },
  sprintMembers: [
    { id: 'se', name: 'SE', role: 'SE', availableDays: 10, productivity: 1 },
    { id: 'qa', name: 'QA', role: 'QA', availableDays: 5, productivity: 1 },
  ],
});
function established(actuals = [], setup = inputs()) {
  const draft = createDraftRelease('alpha', now, setup, actuals);
  const data = buildReleaseChartDataset({
    originalScopeStoryPoints: setup.release.scopeStoryPoints,
    historical: setup.historical, originalSprintMembers: setup.sprintMembers,
    variationPercent: setup.release.variationPercent, completedSprintPoints: actuals,
  });
  return establishRelease(draft, now, establishBaseline(setup.release, setup.historical, setup.sprintMembers, data));
}
const current = record => buildCurrentForecastDataset(record.establishedBaseline, getCurrentPlan(record), record.completedSprintPoints);
const values = point => [point.currentOptimistic, point.currentRealistic, point.currentPessimistic];

test('inherited current plan at Start matches the unchanged BL scenarios and finishes', () => {
  const record = established();
  const r = current(record);
  assert.deepEqual(r.forecastFinishes, { optimistic: 9, realistic: 10, pessimistic: 13 });
  assert.deepEqual(r.scenarioThroughputs, { optimistic: 12, realistic: 10, pessimistic: 8 });
  assert.equal(r.nowSprint, 0);
  assert.equal(r.remaining, 100);
  for (const p of r.chartData) {
    assert.deepEqual(values(p), [p.optimistic, p.realistic, p.pessimistic]);
    assert.equal(p.currentScope, 100);
  }
});

test('CF starts at Now and actual cumulative SP; no CF data is shown in past sprints', () => {
  const record = established([8, 7]);
  const r = current(record);
  assert.equal(r.nowSprint, 2);
  assert.equal(r.completed, 15);
  assert.equal(r.remaining, 85);
  assert.deepEqual(r.forecastFinishes, { optimistic: 10, realistic: 11, pessimistic: 13 });
  assert.deepEqual(r.chartData.slice(0, 3).map(p => p.actual), [0, 8, 15]);
  assert.deepEqual(values(r.chartData[0]), [null, null, null]);
  assert.deepEqual(values(r.chartData[1]), [null, null, null]);
  assert.deepEqual(values(r.chartData[2]), [15, 15, 15]);
  assert.deepEqual(values(r.chartData[3]), [27, 25, 23]);
  assert.equal(r.chartData[3].actual, null);
});

test('scope, forecast variation, SE/QA capacity and productivity drive only CF', () => {
  const record = established([8, 7]);
  const before = structuredClone(record);
  const plan = getCurrentPlan(record);
  plan.scopeStoryPoints = 120;
  plan.variationPercent = 0;
  plan.sprintMembers[0].availableDays = 8;
  plan.sprintMembers[0].productivity = 0.75; // SE 6 SP/sprint
  plan.sprintMembers[1].availableDays = 4; // QA 8 SP/sprint
  const planBefore = structuredClone(plan);
  const actualsBefore = [...record.completedSprintPoints];
  const r = buildCurrentForecastDataset(record.establishedBaseline, plan, record.completedSprintPoints);
  assert.deepEqual(r.scenarioThroughputs, { optimistic: 6, realistic: 6, pessimistic: 6 });
  assert.deepEqual(r.forecastFinishes, { optimistic: 20, realistic: 20, pessimistic: 20 });
  assert.equal(r.scopeStoryPoints, 120);
  assert.equal(r.remaining, 105);
  assert.deepEqual(values(r.chartData[3]), [21, 21, 21]);
  assert.equal(r.chartData.at(-1).currentRealistic, 120);
  assert.equal(r.chartData.at(-1).realistic, 100); // BL extends flat at original scope
  for (const p of record.establishedBaseline.forecast.points) {
    const actual = r.chartData[p.sprintNumber];
    assert.deepEqual([actual.scope, actual.optimistic, actual.realistic, actual.pessimistic],
      [p.scope, p.optimistic, p.realistic, p.pessimistic]);
  }
  assert.deepEqual(record, before);
  assert.deepEqual(plan, planBefore);
  assert.deepEqual(record.completedSprintPoints, actualsBefore);
});

test('saved plan and corrected or appended actuals recompute finish from new Now without changing BL', () => {
  const record = established([8, 7]);
  const plan = getCurrentPlan(record);
  plan.scopeStoryPoints = 120;
  plan.variationPercent = 0;
  plan.sprintMembers[0].availableDays = 6;
  const saved = saveCurrentPlan(record, now, plan);
  assert.equal(current(saved).forecastFinishes.realistic, 20);
  const corrected = replaceReleaseActuals(saved, now, [20, 10]);
  assert.equal(current(corrected).forecastFinishes.realistic, 17);
  const appended = replaceReleaseActuals(corrected, now, [20, 10, 6]);
  const r = current(appended);
  assert.equal(r.nowSprint, 3);
  assert.deepEqual(values(r.chartData[2]), [null, null, null]);
  assert.deepEqual(values(r.chartData[3]), [36, 36, 36]);
  assert.equal(r.forecastFinishes.realistic, 17);
  assert.deepEqual(appended.establishedBaseline, record.establishedBaseline);
});

test('completed scenarios remain flat when CF completes earlier than BL', () => {
  const record = established([8, 7]);
  const plan = getCurrentPlan(record);
  plan.scopeStoryPoints = 35;
  const r = current(saveCurrentPlan(record, now, plan));
  assert.deepEqual(r.forecastFinishes, { optimistic: 4, realistic: 4, pessimistic: 5 });
  assert.equal(r.chartData.at(-1).sprintNumber, 13);
  assert.deepEqual(values(r.chartData.at(-1)), [35, 35, 35]);
  assert.equal(r.chartData.at(-1).scope, 100);
});

test('scope already met or reduced below delivered SP finishes at Now and never erases actuals', () => {
  for (const scope of [15, 10]) {
    const record = established([8, 7]);
    const plan = getCurrentPlan(record);
    plan.scopeStoryPoints = scope;
    plan.sprintMembers.forEach(m => { m.availableDays = 0; });
    const r = current(saveCurrentPlan(record, now, plan));
    assert.equal(r.completed, 15);
    assert.equal(r.remaining, 0);
    assert.equal(r.forecastStatus, 'forecastable');
    assert.equal(r.unavailableReason, null);
    assert.deepEqual(r.forecastFinishes, { optimistic: 2, realistic: 2, pessimistic: 2 });
    assert.deepEqual(values(r.chartData[2]), [15, 15, 15]);
    assert.deepEqual(values(r.chartData.at(-1)), [15, 15, 15]);
    assert.equal(r.chartData[2].currentScope, scope);
    assert.equal(r.chartData[2].actual, 15);
  }
});

test('zero limiting role capacity produces only the Now anchor and no future date', () => {
  const record = established([8, 7]);
  const plan = getCurrentPlan(record);
  plan.sprintMembers[1].availableDays = 0;
  const r = current(saveCurrentPlan(record, now, plan));
  assert.equal(r.forecastStatus, 'not-forecastable');
  assert.equal(r.unavailableReason, 'no-capacity');
  assert.deepEqual(r.forecastFinishes, { optimistic: null, realistic: null, pessimistic: null });
  assert.deepEqual(values(r.chartData[2]), [15, 15, 15]);
  assert.deepEqual(values(r.chartData[3]), [null, null, null]);
  assert.equal(r.chartData.length, 14); // existing BL horizon
});

test('CF can become forecastable when original BL was not forecastable', () => {
  const setup = inputs();
  setup.sprintMembers[0].availableDays = 0;
  const record = established([8], setup);
  const plan = getCurrentPlan(record);
  plan.sprintMembers[0].availableDays = 10;
  const r = current(saveCurrentPlan(record, now, plan));
  assert.equal(r.forecastStatus, 'forecastable');
  assert.equal(r.forecastFinishes.realistic, 11);
  assert.equal(r.chartData.at(-1).realistic, null);
  assert.equal(r.chartData.at(-1).currentRealistic, 100);
});

test('actual delivery beyond the original BL horizon still anchors absolute sprint forecasts', () => {
  const record = established(Array(15).fill(4));
  const r = current(record);
  assert.equal(r.nowSprint, 15);
  assert.equal(r.completed, 60);
  assert.deepEqual(r.forecastFinishes, { optimistic: 19, realistic: 19, pessimistic: 20 });
  assert.equal(r.chartData[15].realistic, 100);
  assert.deepEqual(values(r.chartData[15]), [60, 60, 60]);
  assert.equal(r.chartData[16].actual, null);
});

test('very long forecast reports safe horizon limit instead of allocating or claiming completion', () => {
  const record = established([8, 7]);
  const plan = getCurrentPlan(record);
  plan.sprintMembers[0].availableDays = 0.0001;
  const r = current(saveCurrentPlan(record, now, plan));
  assert.equal(r.forecastStatus, 'not-forecastable');
  assert.equal(r.unavailableReason, 'horizon-exceeded');
  assert.deepEqual(r.forecastFinishes, { optimistic: null, realistic: null, pessimistic: null });
  assert.equal(r.chartData.length, 14);
  assert.deepEqual(values(r.chartData[2]), [15, 15, 15]);
  assert.deepEqual(values(r.chartData[3]), [null, null, null]);
});

test('fractional throughput and story points retain precision', () => {
  const record = established([2.25]);
  const plan = getCurrentPlan(record);
  plan.sprintMembers[0].availableDays = 2.125;
  plan.scopeStoryPoints = 10;
  const r = current(saveCurrentPlan(record, now, plan));
  assert.equal(r.chartData[2].currentRealistic, 4.375);
  assert.equal(r.chartData[3].currentRealistic, 6.5);
  assert.equal(r.forecastFinishes.realistic, 5);
});

test('reject invalid plan and actuals explicitly rather than returning misleading forecasts', () => {
  const record = established();
  const plan = getCurrentPlan(record);
  assert.throws(() => buildCurrentForecastDataset(record.establishedBaseline, { ...plan, variationPercent: 50 }, []), /Invalid current release plan/);
  assert.throws(() => buildCurrentForecastDataset(record.establishedBaseline, plan, [-1]), /non-negative/);
  assert.throws(() => buildCurrentForecastDataset(record.establishedBaseline, plan, [Number.MAX_VALUE, Number.MAX_VALUE]), /finite/);
});
