import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
test('both visibility switches default off and affect only their chart lines, not forecast calculation', () => {
  const s=readFileSync(new URL('../src/ReleaseWorkspace.tsx',import.meta.url),'utf8');
  assert.match(s,/\[showBLScenarios, setShowBLScenarios\] = useState\(false\)/);
  assert.match(s,/\[showCFScenarios, setShowCFScenarios\] = useState\(false\)/);
  assert.match(s,/\(!established \|\| showBLScenarios\) && <Line name="BL Optimistic"/);
  assert.match(s,/\(!established \|\| showBLScenarios\) && <Line name="BL Pessimistic"/);
  assert.match(s,/currentForecast && showCFScenarios && <Line name="CF Optimistic"/);
  assert.match(s,/currentForecast && showCFScenarios && <Line name="CF Pessimistic"/);
  assert.match(s,/<Line name="BL Realistic"/);
  assert.match(s,/currentForecast && <Line name="CF Realistic"/);
  assert.match(s,/buildCurrentForecastDataset\(established, currentPlan, completedActuals, forecastImpactEntries\)/);
  assert.match(s,/\[established, currentPlan, completedActuals, forecastImpactEntries\]/);
  assert.match(s,/const draftData = useMemo\(\(\) => \{/);
  assert.match(s,/Math.max\(baselineScope, displayedRelease.scopeStoryPoints, data.completed, 1\)/);
});

test('established CF is the only forward forecast and missing cloud impacts cannot be ignored', () => {
  const s=readFileSync(new URL('../src/ReleaseWorkspace.tsx',import.meta.url),'utf8');
  const panel=readFileSync(new URL('../src/components/DeliveryImpactPanel.tsx',import.meta.url),'utf8');
  assert.match(s,/impactEntries: forecastImpactEntries/);
  assert.doesNotMatch(s,/buildDeliveryImpactChart\(/);
  assert.match(s,/const chartData = currentForecast\?\.chartData \?\? data\.chartData/);
  assert.match(s,/if \(!forecastImpactEntries\) return \{ dataset: null, error:/);
  assert.match(s,/forecastImpactEntries = impactCloudMode \? \(session.persisted \? impactRegister\?\.entries : \[\]\) : impactEntries/);
  assert.match(s,/planningLocked=\{saving \|\| \(!!established && dirty\)\}/);
  assert.match(panel,/const locked = planningLocked \|\| busy/);
});

test('BL keeps the same dotted style from draft through establishment; CF and actuals stay solid in both charts', () => {
  for (const path of ['../src/ReleaseWorkspace.tsx', '../src/components/ConsolidatedReleaseWorkspace.tsx']) {
    const chart=readFileSync(new URL(path,import.meta.url),'utf8');
    for (const [scenario, colour] of [['Optimistic','#19986f'],['Realistic','#3778e6'],['Pessimistic','#d79b34']]) {
      const bl=chart.split('\n').find(line=>line.includes('<Line name="BL '+scenario+'"'));
      const cf=chart.split('\n').find(line=>line.includes('<Line name="CF '+scenario+'"'));
      assert.ok(bl && cf, path+' '+scenario);
      assert.match(bl,/strokeDasharray="2 5"/);
      assert.match(bl,/strokeLinecap="round"/);
      assert.ok(bl.includes('stroke="'+colour+'"'));
      assert.ok(cf.includes('stroke="'+colour+'"'));
      assert.doesNotMatch(cf,/strokeDasharray/);
    }
    const actual=chart.split('\n').find(line=>line.includes('<Line name="Actual delivered"'));
    assert.ok(actual);
    assert.doesNotMatch(actual,/strokeDasharray/);
    assert.match(actual,/stroke="#15213b"/);
  }
});
