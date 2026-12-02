import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ui = readFileSync(new URL('../src/components/ConsolidatedReleaseWorkspace.tsx', import.meta.url), 'utf8');

test('Iteration 6.3: Chart / Table switch is limited to the consolidated workspace', () => {
  assert.match(ui, /useState<'chart' \| 'table'>\('chart'\)/);
  assert.match(ui, /aria-pressed=\{viewMode === 'chart'\}/);
  assert.match(ui, /aria-pressed=\{viewMode === 'table'\}/);
  assert.match(ui, /viewMode === 'chart' \? <div role="img"/);
  assert.match(ui, /aria-label="Consolidated delivery table"/);
});

test('Iteration 6.3: table uses existing computed chart points, no new calculations', () => {
  assert.match(ui, /const chart = useMemo\(\(\) => dataset\?\.chartData \?\? \[\], \[dataset\]\)/);
  assert.match(ui, /<tbody>\{chart\.map\(point =>/);
  for (const key of ['scope','actual','realistic','optimistic','pessimistic',
    'simulatedRealistic','simulatedOptimistic','simulatedPessimistic']) {
    assert.ok(ui.includes(`point.${key}`), `Missing data field ${key}`);
  }
  assert.match(ui, /typeof value === 'number' \? num\(value\) : value \?\? '—'/);
});

test('Iteration 6.3: scenario and simulated column visibility matches the chart', () => {
  assert.match(ui, /showScenarios \? \[\['optimistic','BL Optimistic'\]/);
  assert.match(ui, /displaySimulation \? \[\['simulatedRealistic','Sim Realistic'\]\]/);
  assert.match(ui, /displaySimulation && showScenarios \? \[\['simulatedOptimistic','Sim Optimistic'\]/);
});
