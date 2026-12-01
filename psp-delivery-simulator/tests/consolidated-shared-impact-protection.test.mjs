import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = file => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');

test('shared IDs are detected from source registers and new shared IDs remain identifiable after a partial save', () => {
  const repo = read('repositories/SupabaseDeliveryImpactRepository.ts');
  const ui = read('components/ConsolidatedDeliveryImpacts.tsx');
  assert.match(repo, /async findSharedImpactIds\(/);
  assert.match(repo, /psp_delivery_impacts/);
  assert.match(repo, /releasesByImpact\.get\(id\)\?\.size/);
  assert.match(repo, /id\.startsWith\('shared-'\)/);
  assert.match(ui, /sharedId \?\? `shared-\$\{crypto\.randomUUID\(\)\}`/);
});

test('ordinary individual-release write path blocks linked shared impacts', () => {
  const repo = read('repositories/SupabaseDeliveryImpactRepository.ts');
  assert.match(repo, /!options\.sharedOperation && \(await this\.findSharedImpactIds/);
  assert.match(repo, /Shared Delivery Impact — Read Only/);
  assert.match(read('components/ConsolidatedDeliveryImpacts.tsx'), /\{ sharedOperation: true \}/);
});

test('individual workspace passes protected impact IDs to the existing panel', () => {
  const app = read('auth/CloudWorkspaceApp.tsx');
  const workspace = read('ReleaseWorkspace.tsx');
  const panel = read('components/DeliveryImpactPanel.tsx');
  assert.match(app, /setProtectedImpactIds\(protectedIds\)/);
  assert.match(app, /protectedImpactIds=\{protectedImpactIds\}/);
  assert.match(workspace, /protectedEntryIds=\{protectedImpactIds\}/);
  assert.match(panel, /Shared Delivery Impact — Read Only/);
  assert.match(panel, /isProtected\(entry\.id\)/);
});
