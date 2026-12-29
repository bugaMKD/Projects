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
    'currentScope','currentRealistic','currentOptimistic','currentPessimistic']) {
    assert.ok(ui.includes(`point.${key}`), `Missing data field ${key}`);
  }
  assert.match(ui, /typeof value === 'number' \? num\(value\) : value \?\? '—'/);
});

test('Iteration 6.3: scenario column visibility matches the chart', () => {
  assert.match(ui, /showBLScenarios \? \[\['optimistic','BL Optimistic'\]/);
});

test('established BL and CF have independent scenario toggles with matched table columns', () => {
  for (const scenario of ['Optimistic', 'Pessimistic']) {
    assert.ok(ui.includes(`showBLScenarios && <Line name="BL ${scenario}"`));
    assert.ok(ui.includes(`displayCF && showCFScenarios && <Line name="CF ${scenario}"`));
    assert.ok(ui.includes(`['current${scenario}','CF ${scenario}']`));
  }
  assert.match(ui, /<Line name="BL Realistic"[^\n]*strokeDasharray="2 5"/);
  assert.match(ui, /CF realistic completion/);
  assert.match(ui, /Current Forecast unavailable/);
});
