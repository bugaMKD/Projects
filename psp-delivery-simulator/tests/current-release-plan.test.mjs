import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createDraftRelease, establishRelease, getCurrentPlan, getCurrentReleaseInputs,
  saveCurrentPlan, replaceReleaseSprintResults,
} from '../src/models/ReleaseRecord.ts';
import { isValidCurrentReleasePlan } from '../src/models/CurrentReleasePlan.ts';
import { LocalStorageReleaseRepository, parseReleaseCollection, RELEASES_STORAGE_KEY } from '../src/repositories/LocalStorageReleaseRepository.ts';
import { createReleaseBackup, parseReleaseBackup } from '../src/services/ReleaseBackup.ts';

const now = '2026-12-24T10:00:00.000Z';
const later = '2026-12-24T11:00:00.000Z';
const inputs = () => ({
  release: { releaseName: 'Alpha', scopeStoryPoints: 200, variationPercent: 15 },
  historical: { deliveredStoryPoints: 100, seEffectiveDays: 100, qaEffectiveDays: 50 },
  sprintMembers: [
    { id: 'se', name: 'SE', role: 'SE', availableDays: 10, productivity: 1 },
    { id: 'qa', name: 'QA', role: 'QA', availableDays: 5, productivity: 1 },
  ],
});
function established() {
  const draft = createDraftRelease('alpha', now, inputs(), [10, 15]);
  return establishRelease(draft, now, {
    ...draft.draft,
    forecast: {
      forecastStatus: 'forecastable',
      forecastFinishes: { optimistic: 18, realistic: 20, pessimistic: 24 },
      scenarioThroughputs: { optimistic: 11.5, realistic: 10, pessimistic: 8.5 },
      points: [{ sprint: 'Start', sprintNumber: 0, scope: 200, optimistic: 0, realistic: 0, pessimistic: 0 }],
    },
  });
}
function changedPlan() {
  const value = getCurrentPlan(established());
  value.scopeStoryPoints = 240;
  value.variationPercent = 20;
  value.sprintMembers[0].availableDays = 8;
  value.sprintMembers.push({ id: 'qa2', name: 'QA2', role: 'QA', availableDays: 2, productivity: 0.75 });
  return value;
}
function repository() {
  let raw = null;
  let writes = 0;
  const storage = {
    getItem: () => raw,
    setItem: (key, value) => { assert.equal(key, RELEASES_STORAGE_KEY); raw = value; writes++; },
  };
  return { repo: new LocalStorageReleaseRepository(storage), storage, writes: () => writes };
}

test('new and legacy established records inherit BL current planning values without a write or alias', () => {
  const record = established();
  assert.equal(record.currentPlan, undefined);
  const plan = getCurrentPlan(record);
  assert.deepEqual(plan, { scopeStoryPoints: 200, variationPercent: 15, sprintMembers: inputs().sprintMembers });
  plan.sprintMembers[0].availableDays = 0;
  assert.equal(record.establishedBaseline.sprintMembers[0].availableDays, 10);
  const { repo, writes } = repository();
  repo.saveRelease(record);
  const loaded = repo.getRelease('alpha');
  assert.deepEqual(getCurrentReleaseInputs(loaded), inputs());
  assert.equal(writes(), 1);
});

test('saving CF changes only currentPlan and timestamp; BL, actuals, name and historical assumptions stay original', () => {
  const record = established();
  const plan = changedPlan();
  const saved = saveCurrentPlan(record, later, plan);
  assert.equal(saved.updatedAt, later);
  assert.equal(saved.createdAt, record.createdAt);
  assert.deepEqual(saved.establishedBaseline, record.establishedBaseline);
  assert.deepEqual(saved.draft, record.draft);
  assert.deepEqual(saved.completedSprintPoints, [10, 15]);
  assert.deepEqual(saved.sprintResults, record.sprintResults);
  assert.equal(record.currentPlan, undefined);
  assert.deepEqual(getCurrentPlan(saved), plan);
  assert.deepEqual(getCurrentReleaseInputs(saved), {
    release: { releaseName: 'Alpha', scopeStoryPoints: 240, variationPercent: 20 },
    historical: inputs().historical,
    sprintMembers: plan.sprintMembers,
  });
  plan.sprintMembers[0].availableDays = 0;
  assert.equal(saved.currentPlan.sprintMembers[0].availableDays, 8);
});

test('saving a current plan leaves a legacy actuals representation unchanged', () => {
  const legacy = structuredClone(established());
  delete legacy.sprintResults;
  const saved = saveCurrentPlan(legacy, later, changedPlan());
  assert.equal(Object.prototype.hasOwnProperty.call(saved, 'sprintResults'), false);
  assert.deepEqual(saved.completedSprintPoints, [10, 15]);
});

test('draft plan cannot be saved as CF; invalid scope, variation, duplicate IDs and extra locked fields are rejected', () => {
  const draft = createDraftRelease('draft', now, inputs());
  const record = established();
  assert.throws(() => saveCurrentPlan(draft, later, changedPlan()), /Establish the baseline/);
  const invalid = [
    { ...changedPlan(), scopeStoryPoints: 0 },
    { ...changedPlan(), scopeStoryPoints: Infinity },
    { ...changedPlan(), variationPercent: 31 },
    { ...changedPlan(), variationPercent: -1 },
    { ...changedPlan(), sprintMembers: [] },
    { ...changedPlan(), sprintMembers: [{ ...changedPlan().sprintMembers[0], productivity: 1.1 }] },
    { ...changedPlan(), sprintMembers: [{ ...changedPlan().sprintMembers[0], availableDays: -1 }] },
    { ...changedPlan(), sprintMembers: [changedPlan().sprintMembers[0], { ...changedPlan().sprintMembers[0], id: ' se ' }] },
    { ...changedPlan(), releaseName: 'Changed' },
    { ...changedPlan(), historical: inputs().historical },
    null,
  ];
  for (const plan of invalid) {
    assert.equal(isValidCurrentReleasePlan(plan), false);
    assert.throws(() => saveCurrentPlan(record, later, plan), /Invalid current release plan/);
    assert.throws(() => parseReleaseCollection({ schemaVersion: 1, releases: [{ ...record, currentPlan: plan }] }), /malformed/);
  }
  assert.throws(() => parseReleaseCollection({ schemaVersion: 1, releases: [{ ...draft, currentPlan: changedPlan() }] }), /malformed/);
});

test('reduced scope and zero capacity are allowed without erasing actual delivery', () => {
  const zeroCapacity = { ...changedPlan(), scopeStoryPoints: 10, variationPercent: 0,
    sprintMembers: changedPlan().sprintMembers.map(member => ({ ...member, availableDays: 0 })) };
  const saved = saveCurrentPlan(established(), later, zeroCapacity);
  assert.equal(saved.currentPlan.scopeStoryPoints, 10);
  assert.deepEqual(saved.completedSprintPoints, [10, 15]);
  assert.equal(saved.establishedBaseline.release.scopeStoryPoints, 200);
});

test('local write, reopen, actual correction and backup preserve current plan and strict BL immutability', () => {
  const { repo, storage, writes } = repository();
  const initial = established();
  repo.saveRelease(initial);
  const saved = saveCurrentPlan(initial, later, changedPlan());
  repo.saveRelease(saved);
  const reopened = new LocalStorageReleaseRepository(storage).getRelease('alpha');
  assert.deepEqual(reopened, saved);
  const actuals = replaceReleaseSprintResults(reopened, later, [
    { completedStoryPoints: 11, seEffectiveDays: 8, qaEffectiveDays: 4 },
    { completedStoryPoints: 15, seEffectiveDays: 9, qaEffectiveDays: 5 },
  ]);
  repo.saveRelease(actuals);
  assert.deepEqual(repo.getRelease('alpha').currentPlan, saved.currentPlan);
  assert.deepEqual(repo.getRelease('alpha').establishedBaseline, initial.establishedBaseline);
  const backup = parseReleaseBackup(createReleaseBackup(repo, later));
  assert.deepEqual(backup.collection.releases[0].currentPlan, saved.currentPlan);
  const reset = structuredClone(actuals);
  delete reset.currentPlan;
  assert.throws(() => repo.saveRelease(reset), /Cannot silently remove/);
  const altered = structuredClone(actuals);
  altered.establishedBaseline.forecast.scenarioThroughputs.realistic = 999;
  assert.throws(() => repo.saveRelease(altered), /Cannot overwrite or unlock/);
  assert.equal(writes(), 3);
});

test('new migration limits established record exception to currentPlan while retaining BL and revision checks', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20261224120000_add_current_release_plan.sql', import.meta.url), 'utf8');
  assert.match(sql, /new\.payload -> 'establishedBaseline' is distinct from old\.payload -> 'establishedBaseline'/);
  assert.match(sql, /new\.payload -> 'draft' is distinct from old\.payload -> 'draft'/);
  assert.match(sql, /new\.payload - 'updatedAt' - 'completedSprintPoints' - 'sprintResults' - 'currentPlan'/);
  assert.match(sql, /old\.payload \? 'currentPlan' and not \(new\.payload \? 'currentPlan'\)/);
  assert.match(sql, /new\.revision := old\.revision \+ 1/);
  assert.match(sql, /before insert or update on public\.psp_releases/);
  assert.match(sql, /Current plan requires an established baseline/);
  assert.match(sql, /Invalid current plan team member/);
  assert.doesNotMatch(sql, /alter table.*disable row level security/i);
});
