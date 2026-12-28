import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = name => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');

test('Iteration 6: common impact id, source-specific audit, and prevalidation for all targets', () => {
  const service = read('services/sharedDeliveryImpact.ts');
  assert.match(service, /prepareSharedImpact/);
  assert.match(service, /new Set\(command\.targets\.map\(t => t\.releaseId\)\)/);
  assert.match(service, /parseDeliveryImpactEntry\(command\.draft, command\.impactId, target\.scopeStoryPoints\)/);
  assert.match(service, /createImpact\(before, command\.draft!, target\.scopeStoryPoints, command\.impactId/);
  assert.match(service, /updateImpact\(before, command\.impactId/);
  assert.match(service, /softDeleteImpact/);
  assert.match(service, /restoreImpact/);
});

test('Iteration 6: per-source Supabase RPC and explicit partial failure recovery', () => {
  const service = read('services/sharedDeliveryImpact.ts');
  const ui = read('components/ConsolidatedDeliveryImpacts.tsx');
  assert.match(service, /for \(const change of changes\)/);
  assert.match(service, /onConfirmed\(change\.releaseId, confirmed\)/);
  assert.match(service, /Shared impact only partially saved/);
  assert.match(ui, /repositories\.current\.get\(releaseId\)!\.apply\(releaseId, before, after, \{ sharedOperation: true \}\)/);
  assert.match(ui, /setRequiresRefresh\(true\)/);
  assert.match(ui, /protectedEntryIds=\{\[\.\.\.linkedIds\]\}/);
});

test('Iteration 6: selectable teams and shared edit in consolidated UI', () => {
  const ui = read('components/ConsolidatedDeliveryImpacts.tsx');
  const panel = read('components/DeliveryImpactPanel.tsx');
  assert.match(ui, /Shared Delivery Impacts/);
  assert.match(ui, /Shared Impact Editor/);
  assert.match(ui, /Shared impact description/);
  assert.match(ui, /Edit shared/);
  assert.match(ui, /Archive shared/);
  assert.match(ui, /Restore shared/);
  assert.match(panel, /protectedEntryIds/);
  assert.match(panel, /isProtected\(entry\.id\)/);
});

test('shared and individual impact editors validate against saved current scope', () => {
  const ui = read('components/ConsolidatedDeliveryImpacts.tsx');
  assert.match(ui, /scopeStoryPoints: getCurrentReleaseInputs\(source.release\).release.scopeStoryPoints/);
  assert.match(ui, /const scope = selected \? getCurrentReleaseInputs\(selected.release\).release.scopeStoryPoints/);
  assert.match(ui, /scopeStoryPoints=\{scope\}/);
});

test('shared group exposes a direct inclusion control and blocks overview navigation during save', () => {
  const ui = read('components/ConsolidatedDeliveryImpacts.tsx');
  const management = read('components/ConsolidatedReleaseManagement.tsx');
  assert.match(ui, /Include in forecast \(all affected releases\)/);
  assert.match(ui, /executeShared\('set-inclusion', id, rows.map\(row => row.sourceId\), undefined, e.target.checked\)/);
  assert.match(ui, /onSavingChange\?\.\(true\)/);
  assert.match(ui, /onSavingChange\?\.\(false\)/);
  assert.match(management, /onSavingChange=\{setBusy\}/);
});
