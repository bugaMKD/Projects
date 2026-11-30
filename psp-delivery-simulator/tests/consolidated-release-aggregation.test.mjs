import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateConsolidatedRelease } from '../src/services/consolidatedReleaseAggregation.ts';
import { createDraftRelease, establishRelease } from '../src/models/ReleaseRecord.ts';
import { establishBaseline } from '../src/models/EstablishedBaseline.ts';
import { buildReleaseChartDataset } from '../src/services/releaseChartData.ts';

const date = '2026-11-30T10:00:00.000Z';
const config = {id:'c1', name:'Joint release', sourceReleaseIds:['A','B']};
const scenario = (id, {scope=100, historicalSP=100, se=100, qa=50, seDays=12, qaDays=6, variation=15, actuals=[7,8], established=false} = {}) => {
  const inputs = {
    release: { releaseName:id, scopeStoryPoints:scope, variationPercent:variation },
    historical: {deliveredStoryPoints: historicalSP, seEffectiveDays:se, qaEffectiveDays:qa},
    sprintMembers: [
      {id:`${id}-se`,name:`SE ${id}`,role:'SE',availableDays:seDays,productivity:1},
      {id:`${id}-qa`,name:`QA ${id}`,role:'QA',availableDays:qaDays,productivity:1},
    ],
  };
  const record = createDraftRelease(id,date,inputs,actuals);
  if (!established) return record;
  const dataset = buildReleaseChartDataset({originalScopeStoryPoints:scope,historical:inputs.historical,originalSprintMembers:inputs.sprintMembers,variationPercent:variation,completedSprintPoints:actuals});
  return establishRelease(record,date,establishBaseline(inputs.release,inputs.historical,inputs.sprintMembers,dataset));
};
const joint = (a,b,impactsA=[],impactsB=[]) => aggregateConsolidatedRelease(config,[{release:a,impacts:impactsA},{release:b,impacts:impactsB}]);
const impact = (id, overrides={}) => ({id,title:id,category:'dependency',mechanism:'throughput',start:2,end:5,deliveryAffectedPercent:30,blockedStoryPoints:null,notes:'',externalUrl:null,isActive:true,isDeleted:false,isAffectingDelivery:true,...overrides});

const near = (actual,expected) => assert.ok(Math.abs(actual-expected) < 1e-6,`${actual} ≠ ${expected}`);

test('sum independent per-sprint curves, not average team productivity',()=>{
  const a=scenario('A',{historicalSP:100,se:50,qa:50,seDays:15,qaDays:15,scope:90});
  const b=scenario('B',{historicalSP:100,se:100,qa:100,seDays:5,qaDays:5,scope:55});
  const result=joint(a,b);
  assert.equal(result.scopeStoryPoints,145);
  assert.equal(result.sources.length,2);
  assert.equal(result.capacity.se.memberCount,2);
  assert.equal(result.capacity.qa.memberCount,2);
  assert.equal(result.capacity.se.futureAvailableDaysPerSprint,20);
  assert.equal(result.capacity.qa.futureEffectiveDaysPerSprint,20);
  assert.deepEqual(result.capacity.members.map(x=>x.sourceReleaseId),['A','A','B','B']);
  for(const sprint of [0,1,2,3,4,5]) {
    const point=result.chartData[sprint];
    for(const name of ['optimistic','realistic','pessimistic']) {
      const expected=result.sources.reduce((sum,s)=>sum+(s.baseline.chartData[sprint]?.[name] ?? s.scopeStoryPoints),0);
      near(point[name],expected);
    }
  }
});

test('finished source stays flat; remaining team keeps forecasting',()=>{
  const result=joint(scenario('A',{scope:10}),scenario('B',{scope:240}));
  const late=result.chartData[8];
  assert.ok(late.realistic > result.chartData[4].realistic);
  near(late.realistic, result.sources.reduce((n,s)=>n+(s.baseline.chartData[8]?.realistic ?? s.scopeStoryPoints),0));
});

test('sum incremental and cumulative actuals while preserving individual input',()=>{
  const a=scenario('A',{actuals:[9,8,0]});
  const b=scenario('B',{actuals:[2,3,7]});
  const before=JSON.stringify([a,b]);
  const result=joint(a,b);
  assert.deepEqual(result.sprintActuals,[11,11,7]);
  assert.deepEqual(result.chartData.slice(0,4).map(p=>p.actual),[0,11,22,29]);
  assert.equal(result.completedStoryPoints,29);
  assert.equal(JSON.stringify([a,b]),before);
});

test('established source uses immutable stored BL rather than recalculation',()=>{
  const a=scenario('A',{established:true});
  const b=scenario('B',{established:true,scope:70});
  const before=JSON.stringify([a,b]);
  const result=joint(a,b);
  for(const name of ['optimistic','realistic','pessimistic']) {
    near(result.chartData[3][name],a.establishedBaseline.forecast.points[3][name]+b.establishedBaseline.forecast.points[3][name]);
  }
  assert.equal(JSON.stringify([a,b]),before);
});

test('reject missing, duplicate or misaligned source records rather than invent actuals',()=>{
  const a=scenario('A');const b=scenario('B');
  assert.throws(()=>aggregateConsolidatedRelease(config,[{release:a}]),/each selected/);
  assert.throws(()=>aggregateConsolidatedRelease(config,[{release:a},{release:a}]),/exactly once/);
  assert.throws(()=>joint(a,scenario('B',{actuals:[1]})),/different recorded sprint counts/);
  assert.throws(()=>aggregateConsolidatedRelease({...config,sourceReleaseIds:['A','A']},[{release:a},{release:b}]),/distinct/);
});

test('excluded, archived and resolved impacts retain independent inclusion rules',()=>{
  const a=scenario('A');const b=scenario('B');
  assert.equal(joint(a,b,[impact('i',{isAffectingDelivery:false})]).simulatedCompletionSprints,null);
  assert.equal(joint(a,b,[impact('i',{isDeleted:true})]).simulatedCompletionSprints,null);
  assert.notEqual(joint(a,b,[impact('i',{isActive:false})]).simulatedCompletionSprints,null);
});

test('simulated totals combine impacted and unaffected teams from actual delivery',()=>{
  const a=scenario('A',{scope:90,actuals:[20,10]});
  const b=scenario('B',{scope:110,actuals:[5,4]});
  const result=joint(a,b,[impact('delay',{start:2,end:4,deliveryAffectedPercent:50})]);
  assert.equal(result.simulationError,null);
  assert.ok(result.simulatedCompletionSprints);
  near(result.chartData[2].simulatedRealistic,39);
  // Full forecast is not simply the sum of standalone BL lines at S3.
  assert.ok(result.chartData[3].simulatedRealistic < result.chartData[3].realistic);
  assert.ok(result.chartData[3].simulatedRealistic > result.sources[0].simulation.chartData[3].simulatedRealistic);
});

test('overlapping impacts surface an error without changing baseline or actual series',()=>{
  const result=joint(scenario('A'),scenario('B'),[impact('one',{start:2,end:4}),impact('two',{start:3,end:5})]);
  assert.match(result.simulationError,/Overlapping impact periods/);
  assert.equal(result.simulatedCompletionSprints,null);
  assert.equal(result.chartData[2].actual,30);
  assert.equal(typeof result.chartData[3].realistic,'number');
});

test('no impacts produces no simulated overlay',()=>{
  const result=joint(scenario('A'),scenario('B'));
  assert.equal(result.simulationError,null);
  assert.equal(result.simulatedCompletionSprints,null);
  assert.ok(result.chartData.every(p=>p.simulatedRealistic===null));
});
