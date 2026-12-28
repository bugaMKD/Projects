import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDraftBaselineDataset } from '../src/services/draftBaselineDataset.ts';
import { establishBaseline } from '../src/models/EstablishedBaseline.ts';
import { buildCurrentForecastDataset } from '../src/services/currentForecastDataset.ts';
import { buildEstablishedBaselineDataset } from '../src/services/establishedBaselineDataset.ts';
import { createDraftRelease, establishRelease, getCurrentPlan } from '../src/models/ReleaseRecord.ts';
import { parseReleaseCollection } from '../src/repositories/LocalStorageReleaseRepository.ts';

const release={releaseName:'Impact baseline',scopeStoryPoints:100,variationPercent:20};
const historical={deliveredStoryPoints:100,seEffectiveDays:100,qaEffectiveDays:50};
const sprintMembers=[
  {id:'se',name:'SE',role:'SE',availableDays:10,productivity:1},
  {id:'qa',name:'QA',role:'QA',availableDays:5,productivity:1},
];
const impact=(overrides={})=>({id:'delay',title:'Delay',category:'risk',mechanism:'throughput',start:0.5,end:3.5,
  deliveryAffectedPercent:50,blockedStoryPoints:null,notes:'',externalUrl:null,isActive:true,isDeleted:false,isAffectingDelivery:true,...overrides});
const draft=(entries=[],actuals=[])=>buildDraftBaselineDataset(release,historical,sprintMembers,actuals,entries);
const date='2026-12-28T10:00:00.000Z';
const record=(dataset)=>establishRelease(createDraftRelease('a',date,{release,historical,sprintMembers},[]),date,
  establishBaseline(release,historical,sprintMembers,dataset));

test('included draft impacts shape BL from Start independently of actuals; excluded/archived do not',()=>{
  const plain=draft();
  assert.deepEqual(plain.forecastFinishes,{optimistic:9,realistic:10,pessimistic:13});
  const impacted=draft([impact()],[18,9]);
  assert.deepEqual(impacted.forecastFinishes,{optimistic:10,realistic:12,pessimistic:14});
  assert.deepEqual(impacted.chartData.slice(0,3).map(p=>p.realistic),[0,7.5,12.5]);
  assert.deepEqual(impacted.chartData.slice(0,3).map(p=>p.actual),[0,18,27]);
  assert.deepEqual(draft([impact({isAffectingDelivery:false})]).chartData,plain.chartData);
  assert.deepEqual(draft([impact({isDeleted:true})]).chartData,plain.chartData);
  assert.deepEqual(draft([impact({isActive:false})]).forecastFinishes,impacted.forecastFinishes);
});

test('freeze included assumptions and curves; CF uses live register once, not the impacted BL rates',()=>{
  const entry=impact();
  const r=record(draft([entry])); const bl=r.establishedBaseline;
  assert.equal(bl.forecast.scenarioThroughputs.realistic,10);
  assert.ok(Object.isFrozen(bl.includedImpacts) && Object.isFrozen(bl.includedImpacts[0]));
  const frozen=JSON.stringify(bl);
  assert.equal(buildCurrentForecastDataset(bl,getCurrentPlan(r),[],[entry]).forecastFinishes.realistic,12);
  entry.isAffectingDelivery=false; entry.title='Changed';
  const cf=buildCurrentForecastDataset(bl,getCurrentPlan(r),[],[entry]);
  assert.equal(cf.forecastFinishes.realistic,10);
  assert.equal(bl.forecast.forecastFinishes.realistic,12);
  assert.equal(bl.includedImpacts[0].title,'Delay');
  assert.equal(JSON.stringify(bl),frozen);
  assert.equal(buildEstablishedBaselineDataset(bl,[25,7]).chartData[2].realistic,12.5);
  assert.deepEqual(parseReleaseCollection(JSON.parse(JSON.stringify({schemaVersion:1,releases:[r]}))).releases[0].establishedBaseline,bl);
});

test('blocked scope and conflicting drafts do not advertise invalid completion or allow establishment',()=>{
  const block=impact({mechanism:'blockedScope',start:0,end:4,blockedStoryPoints:80,deliveryAffectedPercent:null});
  assert.equal(draft([block]).forecastFinishes.realistic,12);
  const conflict=draft([impact(),impact({id:'second',start:2,end:4})],[8]);
  assert.match(conflict.forecastError,/Overlapping impact periods/);
  assert.equal(conflict.forecastFinishes.realistic,null);
  assert.equal(conflict.chartData[1].realistic,null);
  assert.equal(conflict.chartData[1].actual,8);
  assert.throws(()=>establishBaseline(release,historical,sprintMembers,conflict),/Overlapping/);
  assert.match(draft([impact({...block,blockedStoryPoints:101})]).forecastError,/exceeds/);
});

test('legacy BL has no assumed historical impacts; new empty snapshot explicitly records zero',()=>{
  const legacy=record(buildDraftBaselineDataset(release,historical,sprintMembers,[])).establishedBaseline;
  assert.equal(legacy.includedImpacts,undefined);
  const fresh=record(draft()).establishedBaseline;
  assert.deepEqual(fresh.includedImpacts,[]);
  assert.deepEqual(legacy.forecast,fresh.forecast);
});
