import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReleaseChartDataset } from '../src/services/releaseChartData.ts';
import { establishBaseline } from '../src/models/EstablishedBaseline.ts';
import { buildCurrentForecastDataset } from '../src/services/currentForecastDataset.ts';

const historical={deliveredStoryPoints:100,seEffectiveDays:100,qaEffectiveDays:50};
const members=[
  {id:'se',name:'SE',role:'SE',availableDays:10,productivity:1},
  {id:'qa',name:'QA',role:'QA',availableDays:5,productivity:1},
];
const release={releaseName:'Alpha',scopeStoryPoints:100,variationPercent:20};
const baseline=establishBaseline(release,historical,members,buildReleaseChartDataset({
  historical,originalScopeStoryPoints:100,originalSprintMembers:members,variationPercent:20,completedSprintPoints:[],
}));
const plan=(scope=100,variation=20,capacity=members)=>({scopeStoryPoints:scope,variationPercent:variation,sprintMembers:structuredClone(capacity)});
const impact=(extra={})=>({id:'risk',title:'Delivery delay',category:'risk',mechanism:'throughput',start:2,end:4,
  deliveryAffectedPercent:50,blockedStoryPoints:null,notes:'',externalUrl:null,isActive:true,isDeleted:false,isAffectingDelivery:true,...extra});
const block=(extra={})=>impact({id:'dependency',category:'dependency',mechanism:'blockedScope',deliveryAffectedPercent:null,blockedStoryPoints:80,...extra});
const forecast=(entries,actuals=[8,7],current=plan())=>buildCurrentForecastDataset(baseline,current,actuals,entries);
const values=p=>[p.currentOptimistic,p.currentRealistic,p.currentPessimistic];
const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-8,`${actual} != ${expected}`);

test('included throughput changes all CF scenarios from Now, not the frozen BL or actuals',()=>{
  const entries=[impact()], actuals=[8,7], current=plan();
  const before=structuredClone({entries,actuals,current,baseline});
  const cf=forecast(entries,actuals,current);
  assert.equal(cf.includedImpactCount,1);
  assert.deepEqual(cf.scenarioThroughputs,{optimistic:12,realistic:10,pessimistic:8});
  assert.deepEqual(cf.forecastFinishes,{optimistic:11,realistic:12,pessimistic:14});
  assert.deepEqual(values(cf.chartData[1]),[null,null,null]);
  assert.deepEqual(values(cf.chartData[2]),[15,15,15]);
  assert.deepEqual(values(cf.chartData[3]),[21,20,19]);
  assert.deepEqual(values(cf.chartData[4]),[27,25,23]);
  assert.deepEqual(values(cf.chartData[5]),[39,35,31]);
  assert.equal(cf.chartData[3].actual,null);
  for(const original of baseline.forecast.points){
    const point=cf.chartData[original.sprintNumber];
    assert.deepEqual([point.scope,point.optimistic,point.realistic,point.pessimistic],
      [original.scope,original.optimistic,original.realistic,original.pessimistic]);
  }
  assert.deepEqual({entries,actuals,current,baseline},before);
});

test('fractional and partly elapsed impacts use CURRENT scope, capacity and variation',()=>{
  const team=structuredClone(members);team[0].availableDays=6;
  const cf=forecast([impact({start:1.5,end:3.5})],[8,7],plan(120,20,team));
  assert.deepEqual(cf.forecastFinishes,{optimistic:18,realistic:21,pessimistic:25});
  near(cf.chartData[3].currentRealistic,18);
  near(cf.chartData[4].currentRealistic,22.5);
  assert.equal(cf.chartData[0].scope,100);
  assert.equal(cf.chartData[0].currentScope,120);
  assert.equal(cf.chartData.at(-1).currentRealistic,120);
  assert.equal(cf.chartData.at(-1).realistic,100);
});

test('resolved but included still applies; excluded and archived entries never alter CF',()=>{
  const normal=forecast([impact()]);
  const resolved=forecast([impact({isActive:false})]);
  assert.deepEqual(resolved,normal);
  const excluded=forecast([impact({isAffectingDelivery:false}),impact({isDeleted:true,id:'archived'})]);
  assert.deepEqual(excluded,forecast([]));
});

test('expired impacts and overlaps entirely in the past do not affect remaining CF',()=>{
  const r=forecast([impact({start:0,end:2}),impact({id:'old',start:0.5,end:1.5}),block({end:2,start:0,blockedStoryPoints:200})]);
  assert.deepEqual(r,forecast([]));
  const next=forecast([impact()], [8,7,10,10]);
  assert.deepEqual(next,forecast([], [8,7,10,10]));
});

test('blocked scope uses current target and preserves actuals already beyond the unblocked ceiling',()=>{
  const team=structuredClone(members);team[0].availableDays=6;
  const cf=forecast([block({start:2,end:6,blockedStoryPoints:90})],[8,7],plan(120,0,team));
  assert.equal(cf.forecastFinishes.realistic,21);
  assert.equal(cf.chartData[6].currentRealistic,30);
  assert.equal(cf.chartData[7].currentRealistic,36);
  const pastCeiling=forecast([block({start:0,end:4,blockedStoryPoints:90})],[8,7]);
  assert.equal(pastCeiling.chartData[2].currentRealistic,15);
  assert.equal(pastCeiling.chartData[4].currentRealistic,15);
  assert.equal(pastCeiling.chartData[5].currentRealistic,25);
});

test('current scope reduction reports invalid included block without modifying register',()=>{
  const entries=[block({blockedStoryPoints:80})];
  const original=structuredClone(entries);
  assert.throws(()=>forecast(entries,[8,7],plan(60)),/Blocked scope exceeds the current release scope/);
  assert.deepEqual(entries,original);
  assert.equal(forecast([block({blockedStoryPoints:80,isAffectingDelivery:false})],[8,7],plan(60)).forecastFinishes.realistic,7);
});

test('combined throughput and blocked scope follow both existing mechanisms',()=>{
  const cf=forecast([impact({start:2,end:4}),block({start:2,end:5,blockedStoryPoints:80})]);
  assert.equal(cf.chartData[3].currentRealistic,20);
  assert.equal(cf.chartData[5].currentRealistic,20);
  assert.equal(cf.chartData[6].currentRealistic,30);
  assert.equal(cf.forecastFinishes.realistic,13);
});

test('ambiguous overlaps and multiple included blocked scopes fail explicitly',()=>{
  assert.throws(()=>forecast([impact(),impact({id:'overlap',start:3,end:5})]),/Overlapping impact periods/);
  assert.throws(()=>forecast([block(),block({id:'another',start:5,end:6})]),/combined scope/);
});

test('already delivered scope finishes at Now even if included impacts remain',()=>{
  const cf=forecast([impact({start:2,end:100,deliveryAffectedPercent:100})],[8,7],plan(10));
  assert.deepEqual(cf.forecastFinishes,{optimistic:2,realistic:2,pessimistic:2});
  assert.equal(cf.chartData[2].currentRealistic,15);
  assert.equal(cf.remaining,0);
  assert.equal(cf.includedImpactCount,0);
});

test('zero capacity and a prolonged complete stoppage never fabricate a completion',()=>{
  const zero=structuredClone(members);zero[1].availableDays=0;
  const noCapacity=forecast([impact()],[8,7],plan(100,20,zero));
  assert.equal(noCapacity.unavailableReason,'no-capacity');
  assert.equal(noCapacity.forecastFinishes.realistic,null);
  const delayed=forecast([impact({end:20000,deliveryAffectedPercent:100})]);
  assert.equal(delayed.unavailableReason,'horizon-exceeded');
  assert.deepEqual(delayed.forecastFinishes,{optimistic:null,realistic:null,pessimistic:null});
  assert.equal(delayed.chartData[2].currentRealistic,15);
  assert.equal(delayed.chartData[3].currentRealistic,null);
  assert.equal(delayed.chartData.length,14);
});
