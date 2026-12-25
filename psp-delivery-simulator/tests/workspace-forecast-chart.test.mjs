import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildReleaseChartDataset } from '../src/services/releaseChartData.ts';
import { establishBaseline } from '../src/models/EstablishedBaseline.ts';
import { buildEstablishedBaselineDataset } from '../src/services/establishedBaselineDataset.ts';
import { buildCurrentForecastDataset } from '../src/services/currentForecastDataset.ts';
import { buildDeliveryImpactChart } from '../src/services/deliveryImpactChart.ts';
import { combineCurrentForecastAndImpactPreview } from '../src/services/workspaceForecastChart.ts';

const historical = { deliveredStoryPoints:100, seEffectiveDays:100, qaEffectiveDays:50 };
const sprintMembers = [
  {id:'se',name:'SE',role:'SE',availableDays:10,productivity:1},
  {id:'qa',name:'QA',role:'QA',availableDays:5,productivity:1},
];
const release = {releaseName:'Alpha',scopeStoryPoints:100,variationPercent:20};
const snapshot = establishBaseline(release, historical, sprintMembers, buildReleaseChartDataset({
  historical, originalScopeStoryPoints:100, originalSprintMembers:sprintMembers, variationPercent:20, completedSprintPoints:[],
}));
const actuals = [8,7];
const base = buildEstablishedBaselineDataset(snapshot,actuals);
const impact = (extra={}) => ({id:'impact',title:'Delay',category:'risk',mechanism:'throughput',
  start:2,end:4,deliveryAffectedPercent:50,blockedStoryPoints:null,notes:'',externalUrl:null,isActive:true,isAffectingDelivery:true,isDeleted:false,...extra});
const forecast = (scope=100, members=sprintMembers) => buildCurrentForecastDataset(snapshot,
  {scopeStoryPoints:scope,variationPercent:20,sprintMembers:members}, actuals);
const preview = entries => buildDeliveryImpactChart(base,100,actuals,entries);

test('combined chart keeps both scopes and immutable BL while CF extends beyond original horizon', () => {
  const cf=forecast(200), sim=preview([]);
  const cfBefore=structuredClone(cf), simBefore=structuredClone(sim);
  const chart=combineCurrentForecastAndImpactPreview(cf,sim);
  assert.equal(chart.length,cf.chartData.length);
  assert.equal(chart.at(-1).scope,100);
  assert.equal(chart.at(-1).currentScope,200);
  assert.equal(chart.at(-1).realistic,100);
  assert.equal(chart.at(-1).currentRealistic,200);
  assert.equal(chart[1].actual,8);
  assert.equal(chart[1].currentRealistic,null);
  assert.equal(chart[2].actual,15);
  assert.equal(chart[2].currentRealistic,15);
  assert.ok(chart.every(p=>p.simulatedRealistic===null));
  assert.deepEqual(cf,cfBefore);
  assert.deepEqual(sim,simBefore);
});

test('longer legacy preview extends completed CF without changing the independent scenarios', () => {
  const cf=forecast(35), sim=preview([impact({end:20,deliveryAffectedPercent:100})]);
  assert.ok(sim.chartData.length>cf.chartData.length);
  const chart=combineCurrentForecastAndImpactPreview(cf,sim);
  assert.equal(chart.length,sim.chartData.length);
  assert.equal(chart[3].currentRealistic,25);
  assert.equal(chart[3].simulatedRealistic,15);
  assert.equal(chart.at(-1).currentRealistic,35);
  assert.equal(chart.at(-1).simulatedRealistic,100);
  assert.equal(chart.at(-1).realistic,100);
});

test('legacy impact error does not erase valid CF; unforecastable CF does not extend into future', () => {
  const invalid=preview([impact(),impact({id:'other',start:3,end:5})]);
  assert.ok(invalid.error);
  const cf=forecast(200);
  const chart=combineCurrentForecastAndImpactPreview(cf,invalid);
  assert.equal(chart.at(-1).currentRealistic,200);
  assert.ok(chart.every(p=>p.simulatedRealistic===null));
  const noCapacity=forecast(100,sprintMembers.map(m=>({...m,availableDays:0})));
  const long=combineCurrentForecastAndImpactPreview(noCapacity,preview([impact({end:20,deliveryAffectedPercent:100})]));
  assert.equal(long[2].currentRealistic,15);
  assert.ok(long.slice(3).every(p=>p.currentRealistic===null));
});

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
  assert.match(s,/buildCurrentForecastDataset\(established, currentPlan, completedActuals\)/);
  assert.match(s,/\[established, currentPlan, completedActuals\]/);
  assert.match(s,/const draftData = useMemo\(\(\) => established \? null : buildReleaseChartDataset/);
  assert.match(s,/Math.max\(baselineScope, displayedRelease.scopeStoryPoints, data.completed, 1\)/);
});
