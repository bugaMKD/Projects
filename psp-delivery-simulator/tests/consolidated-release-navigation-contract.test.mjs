import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const management = read('../src/components/ConsolidatedReleaseManagement.tsx');
const cloud = read('../src/auth/CloudWorkspaceApp.tsx');
test('individual Release Management is hidden for a consolidated page without changing individual release logic', () => {
  assert.match(cloud, /!consolidatedWorkspaceOpen/);
  assert.match(cloud, /managementTab === 'individual'/);
  assert.match(cloud, /<ReleaseManagement/);
  assert.match(cloud, /workspaceOpen=\{consolidatedWorkspaceOpen\}/);
  assert.match(cloud, /setConsolidatedWorkspaceOpen\(false\)/);
});
test('consolidated delivery and configuration live on separate tabs of a dedicated page', () => {
  assert.match(management, /Consolidated Release Page/);
  assert.match(management, /Delivery Overview/);
  assert.match(management, /Configuration/);
  assert.match(management, /tab === 'overview' && active && <ConsolidatedReleaseWorkspace/);
  assert.match(management, /tab === 'configuration'/);
  assert.match(management, /Back to Release Management/);
});
test('unsaved configuration is guarded on tabs, back, and global navigation', () => {
  assert.match(management, /allowDiscard/);
  assert.match(management, /onDirtyChange\(isDirty\)/);
  assert.match(cloud, /consolidatedDirtyRef\.current/);
  assert.match(cloud, /const acceptLeave/);
});
test('configuration updates only consolidated references', () => {
  assert.match(management, /repository\.save\(id, \{ name, sourceReleaseIds: selected \}/);
  assert.doesNotMatch(management, /\.saveRelease\(|establishBaseline\(|replaceReleaseSprintResults\(/);
});
