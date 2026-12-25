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
  assert.match(s,/const draftData = useMemo\(\(\) => established \? null : buildReleaseChartDataset/);
  assert.match(s,/Math.max\(baselineScope, displayedRelease.scopeStoryPoints, data.completed, 1\)/);
});

test('established CF is the only forward forecast and missing cloud impacts cannot be ignored', () => {
  const s=readFileSync(new URL('../src/ReleaseWorkspace.tsx',import.meta.url),'utf8');
  const panel=readFileSync(new URL('../src/components/DeliveryImpactPanel.tsx',import.meta.url),'utf8');
  assert.match(s,/const hasIncludedImpacts = !established &&/);
  assert.match(s,/established \? null : buildDeliveryImpactChart\(/);
  assert.match(s,/const chartData = currentForecast\?\.chartData \?\? impactChart\?\.chartData/);
  assert.match(s,/if \(!forecastImpactEntries\) return \{ dataset: null, error:/);
  assert.match(s,/forecastImpactEntries = impactCloudMode \? impactRegister\?\.entries : impactEntries/);
  assert.match(s,/planningLocked=\{!!established && dirty\}/);
  assert.match(panel,/const locked = planningLocked \|\| busy/);
});
