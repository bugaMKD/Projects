import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const workspace = read('../src/ReleaseWorkspace.tsx');
const local = read('../src/App.tsx');
const cloud = read('../src/auth/CloudWorkspaceApp.tsx');

test('current planning fields become editable but original identity and history stay locked', () => {
  assert.match(workspace, /disabled=\{!!established \|\| saving\} aria-label="Release name"/);
  assert.match(workspace, /disabled=\{planEditingBlocked\} aria-label=\{established \? 'Current release scope \(SP\)'/);
  assert.match(workspace, /disabled=\{planEditingBlocked\} aria-label="Forecast variation percentage"/);
  assert.match(workspace, /if \(established\) nextForm = \{\.\.\.nextForm, releaseName: established\.release\.releaseName\}/);
  assert.match(workspace, /disabled=\{!!established\} aria-label=\{field\.label\}/);
  assert.match(workspace, /const editing = editingCapacityMemberId === member\.id;/);
});

test('current plan uses explicit save and discard, protects pending edits and actuals', () => {
  assert.match(workspace, /hasUnsavedCurrentPlanChanges\(session, currentPlan\) \|\| !eligibility\.allowed \|\| editingCapacityMemberId !== null/);
  assert.match(workspace, /canSaveCurrentPlan = !!established && session\.persisted && dirty && eligibility\.allowed && editingCapacityMemberId === null && !planEditingBlocked/);
  assert.match(workspace, /runSave\(\(\) => onSaveCurrentPlan\(currentPlan\)/);
  assert.match(workspace, /onClick=\{discardCurrentPlan\}/);
  assert.match(workspace, /setValidSprintMembers\(session\.committed\.sprintMembers\.map/);
  assert.match(workspace, /const canEditActuals = session\.persisted && !dirty/);
  assert.match(workspace, /actualPreviewDirty \|\| pendingSprintCorrection \|\| pendingSprintEntry/);
});

test('local and remote saves use separate current plan operations; remote publishes confirmed persistence only', () => {
  assert.match(local, /persistWorkspaceCurrentPlan\(repository, session, new Date\(\)\.toISOString\(\), plan\)/);
  assert.match(local, /onSaveCurrentPlan=\{saveCurrentPlan\}/);
  assert.match(cloud, /prepareWorkspaceCurrentPlanSave\(active, new Date\(\)\.toISOString\(\), plan\)/);
  assert.match(cloud, /onSaveCurrentPlan=\{saveCurrentPlan\}/);
  assert.match(cloud, /await repository\.saveRelease\(next\);\s*setSession\(hydrateWorkspaceSession\(next\)\)/);
});

test('current scope and capacity metrics preview applied inputs; BL stays frozen and current impacts feed CF', () => {
  assert.match(workspace, /const displayedRelease = validDraft/);
  assert.match(workspace, /const baselineScope = established\?\.release\.scopeStoryPoints \?\? validDraft\.scopeStoryPoints/);
  assert.match(workspace, /buildEstablishedBaselineDataset\(established, completedActuals\)/);
  assert.match(workspace, /DeliveryImpactPanel scopeStoryPoints=\{displayedRelease.scopeStoryPoints\} planningLocked=\{saving \|\| \(!!established && dirty\)\}/);
  assert.match(workspace, /buildCurrentForecastDataset\(established, currentPlan, completedActuals, forecastImpactEntries\)/);
  assert.match(workspace, /impactCloudMode \? \(session.persisted \? impactRegister\?\.entries : \[\]\) : impactEntries/);
  assert.match(workspace, /Delivery impacts have not loaded/);
  assert.match(workspace, /const currentVelocity = currentCapacity\.realisticStoryPointsPerSprint/);
});
