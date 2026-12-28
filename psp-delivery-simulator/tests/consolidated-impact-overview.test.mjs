import test from 'node:test';
import assert from 'node:assert/strict';
import { buildImpactOverview, saveOverviewImpactInclusion } from '../src/services/consolidatedImpactOverview.ts';
import { createImpact, emptyImpactRegister, setImpactFlags, softDeleteImpact } from '../src/models/DeliveryImpactAudit.ts';
import { createDraftRelease, establishRelease } from '../src/models/ReleaseRecord.ts';
import { establishBaseline } from '../src/models/EstablishedBaseline.ts';
import { buildReleaseChartDataset } from '../src/services/releaseChartData.ts';
import { aggregateConsolidatedRelease } from '../src/services/consolidatedReleaseAggregation.ts';

const date='2026-12-28T10:00:00Z', actor='test';
const draft={title:'Supplier delay',category:'dependency',mechanism:'throughput',start:'0',end:'4',value:'50',notes:'History',externalUrl:''};
const reg=(id, suffix='a')=>createImpact(emptyImpactRegister(),draft,100,id,actor,date,'created-'+suffix);
const source=(releaseId,register)=>({releaseId,releaseName:releaseId,scopeStoryPoints:100,completedSprints:0,register});
const owners=(...rows)=>new Map(rows.map(([id,...ids])=>[id,new Set(ids)]));
const linked='shared-1';
const both=()=>[source('A',reg(linked,'a')),source('B',reg(linked,'b'))];
const allOwners=owners([linked,'A','B']);
const fakeRepo=(ownerMap, calls, id)=>({
  async findImpactOwners(){return ownerMap},
  async apply(releaseId,before,after,options){calls.push({id,releaseId,before,after,options});return after},
});
const release=id=>{
  const inputs={release:{releaseName:id,scopeStoryPoints:100,variationPercent:20},historical:{deliveredStoryPoints:100,seEffectiveDays:100,qaEffectiveDays:50},sprintMembers:[
    {id:'SE',name:'SE',role:'SE',availableDays:10,productivity:1},
    {id:'QA',name:'QA',role:'QA',availableDays:5,productivity:1}
  ]};
  return establishRelease(createDraftRelease(id,date,inputs,[]),date,establishBaseline(inputs.release,inputs.historical,inputs.sprintMembers,
    buildReleaseChartDataset({originalScopeStoryPoints:100,originalSprintMembers:inputs.sprintMembers,historical:inputs.historical,variationPercent:20,completedSprintPoints:[]})));
};
const cf=(sources)=>aggregateConsolidatedRelease({id:'joint',name:'Joint',sourceReleaseIds:['A','B']},sources.map(s=>({release:release(s.releaseId),impacts:s.register.entries})));

test('one row per shared impact, excluded entries remain visible, archived-only entries do not',()=>{
  let a=reg(linked);
  a=createImpact(a,{...draft,title:'Individual'},100,'individual',actor,date,'id2');
  a=setImpactFlags(a,'individual',{isAffectingDelivery:false},actor,date,'id3');
  a=createImpact(a,draft,100,'archived',actor,date,'id4');
  a=softDeleteImpact(a,'archived',actor,date,'id5');
  const rows=buildImpactOverview([source('A',a),both()[1]],owners([linked,'A','B'],['individual','A'],['archived','A']));
  assert.equal(rows.length,2);
  assert.equal(rows[0].members.length,2);
  assert.equal(rows[0].shared,true);
  assert.equal(rows[0].disabledReason,null);
  assert.equal(rows[1].inclusion,'excluded');
  assert.equal(rows[1].shared,false);
});
test('compact shared toggle uses confirmed audited writes and changes only CF',async()=>{
  let sources=both();
  const calls=[];
  const original=cf(sources);
  const row=buildImpactOverview(sources,allOwners)[0];
  const confirm=(id,register)=>{sources=sources.map(s=>s.releaseId===id?{...s,register}:s)};
  await saveOverviewImpactInclusion(row,false,id=>fakeRepo(allOwners,calls,id),confirm,actor,date,['audit-a','audit-b']);
  assert.equal(calls.length,2);
  assert.ok(calls.every(call=>call.options.sharedOperation===true));
  assert.ok(calls.every(call=>call.after.audit.at(-1).action==='updated'));
  const excluded=cf(sources);
  assert.equal(original.currentCompletionSprints.realistic,12);
  assert.equal(excluded.currentCompletionSprints.realistic,10);
  assert.equal(excluded.chartData[4].currentRealistic,80);
  assert.equal(original.chartData[4].currentRealistic,40);
  assert.deepEqual(excluded.baselineCompletionSprints,original.baselineCompletionSprints);
  await saveOverviewImpactInclusion(buildImpactOverview(sources,allOwners)[0],true,id=>fakeRepo(allOwners,calls,id),confirm,actor,date,['back-a','back-b']);
  assert.deepEqual(cf(sources).chartData,original.chartData);
});
test('one individual owner uses the ordinary protected repository path',async()=>{
  const row=buildImpactOverview([source('A',reg('individual'))],owners(['individual','A']))[0];
  const calls=[];
  await saveOverviewImpactInclusion(row,false,id=>fakeRepo(owners(['individual','A']),calls,id),()=>{},actor,date,['audit']);
  assert.equal(calls.length,1);
  assert.equal(calls[0].options,undefined);
  assert.equal(calls[0].after.entries[0].isAffectingDelivery,false);
  assert.equal(calls[0].after.entries[0].isActive,true);
});
test('partial group or archived linked owner is read-only, and ownership is rechecked before any writes',async()=>{
  assert.ok(buildImpactOverview(both(),owners([linked,'A','B','C']))[0].disabledReason);
  const archived=softDeleteImpact(both()[1].register,linked,actor,date,'archived');
  assert.ok(buildImpactOverview([both()[0],source('B',archived)],allOwners)[0].disabledReason);
  assert.ok(buildImpactOverview([both()[0]],owners([linked,'A']))[0].disabledReason);
  const row=buildImpactOverview(both(),allOwners)[0], calls=[];
  await assert.rejects(saveOverviewImpactInclusion(row,false,id=>fakeRepo(owners([linked,'A','B','C']),calls,id),()=>{},actor,date,['aa','bb']),/ownership changed/);
  assert.equal(calls.length,0);
});
test('mixed inclusion is explicit and updates only owners that need change',async()=>{
  const [a,b]=both();
  const excluded=source('B',setImpactFlags(b.register,linked,{isAffectingDelivery:false},actor,date,'old'));
  const row=buildImpactOverview([a,excluded],allOwners)[0],calls=[];
  assert.equal(row.inclusion,'mixed');
  await saveOverviewImpactInclusion(row,true,id=>fakeRepo(allOwners,calls,id),()=>{},actor,date,['aa','bb']);
  assert.deepEqual(calls.map(c=>c.releaseId),['B']);
});
