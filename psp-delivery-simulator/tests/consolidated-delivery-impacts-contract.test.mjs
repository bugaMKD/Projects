import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const directory = new URL('../src/components/', import.meta.url);
const management = readFileSync(new URL('ConsolidatedReleaseManagement.tsx', directory), 'utf8');
const impacts = readFileSync(new URL('ConsolidatedDeliveryImpacts.tsx', directory), 'utf8');

test('Iteration 5: dedicated consolidated workspace exposes team impacts tab', () => {
  assert.match(management, /type Tab = 'overview' \| 'configuration' \| 'impacts'/);
  assert.match(management, />Delivery Impacts<\/button>/);
  assert.match(management, /tab === 'impacts' && active && <ConsolidatedDeliveryImpacts/);
  assert.match(management, /disabled=\{isCreating \|\| busy\} aria-current=\{tab === 'impacts'/);
});

test('Iteration 5: impacts are owned and saved through an individual release', () => {
  assert.match(impacts, /new SupabaseDeliveryImpactRepository\(client\)/);
  assert.match(impacts, /repository\.load\(id\)/);
  assert.match(impacts, /repository\.apply\(id, before, after\)/);
  assert.match(impacts, /source\.register !== before/);
  assert.match(impacts, /<DeliveryImpactPanel key=\{selectedId\}/);
  assert.match(impacts, /cloudMode/);
  assert.match(impacts, /onCommit=\{commit\}/);
  assert.doesNotMatch(impacts, /psp_consolidated_delivery_impacts|psp_apply_consolidated_impact/);
});

test('Iteration 5: team ownership visible and chosen for creation; no transfer action', () => {
  assert.match(impacts, /Affected release \/ team/);
  assert.match(impacts, /Owning release/);
  assert.match(impacts, /Combined impact register/);
  assert.match(impacts, /Filter impact register by status/);
  assert.match(impacts, /entry\.isDeleted/);
  assert.match(impacts, /Source release \(/);
  assert.doesNotMatch(impacts, /transferImpact|changeImpactOwner/);
});
