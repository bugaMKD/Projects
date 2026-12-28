import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const cloud = read('../src/auth/CloudWorkspaceApp.tsx');
const workspace = read('../src/ReleaseWorkspace.tsx');
const panel = read('../src/components/DeliveryImpactPanel.tsx');

test('authenticated workspace loads the impact register before opening release', () => {
  assert.match(cloud, /const impacts = await impactRepository\.load\(id\)/);
  assert.ok(cloud.indexOf('const impacts = await impactRepository.load(id)') < cloud.indexOf('setSession(hydrateWorkspaceSession(record))'));
  assert.match(cloud, /impactCloudMode impactRegister=\{impactRegister\}/);
});

test('cloud edit awaits RPC and publishes only confirmed state', () => {
  assert.match(cloud, /const confirmed = await impactRepository\.apply\(session\.saved\.id, before, after\)/);
  assert.match(cloud, /setImpactRegister\(confirmed\)/);
  assert.ok(cloud.indexOf('await impactRepository.apply(session.saved.id, before, after)') < cloud.indexOf('setImpactRegister(confirmed)'));
  assert.match(panel, /await onCommit\(register, next\)/);
  assert.match(panel, /if \(!onCommit\) throw new Error/);
  assert.match(panel, /disabled=\{locked\}/);
});

test('local preview remains available and baseline chart reads loaded entries', () => {
  assert.match(panel, /cloudMode = false/);
  assert.match(panel, /setLocalRegister\(next\)/);
  assert.match(workspace, /onEntriesChange=\{setImpactEntries\}/);
  assert.match(workspace, /impactEntries: forecastImpactEntries/);
});

test('audit history declares cloud-confirmed actor and no session-only claim in cloud mode', () => {
  assert.match(panel, /Supabase audit · verified user ID and server timestamp/);
  assert.match(panel, /restoreImpact\(old,entry\.id/);
  assert.match(panel, /softDeleteImpact\(old,entry\.id/);
});
