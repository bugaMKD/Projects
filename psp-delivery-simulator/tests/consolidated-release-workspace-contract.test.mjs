import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const component = readFileSync(new URL('../src/components/ConsolidatedReleaseWorkspace.tsx', import.meta.url), 'utf8');
const management = readFileSync(new URL('../src/components/ConsolidatedReleaseManagement.tsx', import.meta.url), 'utf8');
test('read-only consolidated workspace loads individual saved releases and authenticated impact registers', () => {
  assert.match(component,/releases\.getRelease\(id\)/);
  assert.match(component,/impacts\.load\(id\)/);
  assert.match(component,/aggregateConsolidatedRelease\(consolidated, sources\)/);
  assert.doesNotMatch(component,/\.saveRelease\(|\.apply\(|\.update\(/);
});
test('combined forecast and individual breakdown are shown separately', () => {
  for (const term of ['Combined burn-up','Individual release breakdown','BL Realistic','Actual delivered','Sim Realistic','Scope']) assert.ok(component.includes(term), term);
});
test('source management retains composition editor and adds a read-only delivery viewer', () => {
  assert.match(management,/ConsolidatedReleaseWorkspace/);
  assert.match(management,/Delivery Overview/);
  assert.match(management,/Configuration/);
});
