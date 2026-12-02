import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const cloud = readFileSync(new URL('../src/auth/CloudWorkspaceApp.tsx', import.meta.url), 'utf8');
const individual = readFileSync(new URL('../src/components/ReleaseManagement.tsx', import.meta.url), 'utf8');
const consolidated = readFileSync(new URL('../src/components/ConsolidatedReleaseManagement.tsx', import.meta.url), 'utf8');

test('Iteration 6.4: management offers two distinct tabs with individual default', () => {
  assert.match(cloud, /managementTab, setManagementTab\] = useState<'individual' \| 'consolidated'>\('individual'\)/);
  assert.match(cloud, /role="tablist"/);
  assert.match(cloud, /aria-selected=\{managementTab === 'individual'\}/);
  assert.match(cloud, /aria-selected=\{managementTab === 'consolidated'\}/);
  assert.match(cloud, /Individual Releases/);
  assert.match(cloud, /Consolidated Releases/);
});

test('Iteration 6.4: each tab renders its original management component', () => {
  assert.match(cloud, /managementTab === 'individual' && <div[^>]+><ReleaseManagement/);
  assert.match(cloud, /\(consolidatedWorkspaceOpen \|\| managementTab === 'consolidated'\) && <div[^>]+><ConsolidatedReleaseManagement/);
  assert.match(cloud, /onExportBackup=\{downloadBackup\} hideTitle/);
  assert.match(individual, /hideTitle\?: boolean/);
  assert.match(individual, /onDuplicate\(record\.id\)/);
  assert.match(individual, /onOpen\(record\.id\)/);
  assert.match(individual, /onDelete\(record\.id\)/);
  assert.match(consolidated, /\+ New Consolidated Release/);
  assert.match(consolidated, /onClick=\{\(\) => open\(item\)\}/);
});

test('Iteration 6.4: selected tab survives navigation and consolidated page remains distinct', () => {
  const tabState = cloud.match(/const \[managementTab,[^\n]+/g) ?? [];
  assert.equal(tabState.length, 1);
  // Navigation returns to management but does not reset the chosen tab.
  assert.match(cloud, /const goManagement = \(\) =>/);
  assert.doesNotMatch(cloud, /setManagementTab\('individual'\);\s*setNavigation\(navigateToManagement\)/);
  assert.match(cloud, /!consolidatedWorkspaceOpen &&\s*<div className="psp-release-management-tabs"/);
  assert.match(cloud, /workspaceOpen=\{consolidatedWorkspaceOpen\}/);
});
