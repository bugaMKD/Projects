import test from 'node:test';
import assert from 'node:assert/strict';
import { createImpact, emptyImpactRegister, setImpactFlags, softDeleteImpact } from '../src/models/DeliveryImpactAudit.ts';
import { prepareSharedImpact, applySharedImpact } from '../src/services/sharedDeliveryImpact.ts';

const at='2026-12-28T10:00:00Z', actor='test', impactId='shared-test';
const draft={title:'Supplier delay',category:'dependency',mechanism:'blockedScope',start:'0',end:'4',value:'80',notes:'Keep history',externalUrl:''};
const target=(releaseId, scopeStoryPoints=100, register=createImpact(emptyImpactRegister(),draft,100,impactId,actor,at,'created-'+releaseId))=>({releaseId,releaseName:releaseId,scopeStoryPoints,register});
const prepare=(targets,included)=>prepareSharedImpact({action:'set-inclusion',impactId,targets,included},actor,at,targets.map(t=>'audit-'+t.releaseId+'-'+t.register.audit.length));

test('shared inclusion changes only that flag on every owner and records an immutable audit event', async ()=>{
  const a=target('A'), b=target('B');
  const resolved=setImpactFlags(b.register,impactId,{isActive:false},actor,at,'resolve-B');
  const inputs=[a,{...b,register:resolved}];
  const before=JSON.stringify(inputs);
  const changes=prepare(inputs,false);
  assert.equal(changes.length,2);
  for(const change of changes){
    assert.deepEqual(change.after.entries[0],{...change.before.entries[0],isAffectingDelivery:false});
    assert.equal(change.after.audit.at(-1).action,'updated');
    assert.equal(change.after.audit.at(-1).version,change.before.audit.length+1);
    assert.equal(change.after.audit.at(-1).snapshot.isAffectingDelivery,false);
  }
  assert.equal(JSON.stringify(inputs),before);
  const confirmed=[];
  await applySharedImpact(changes,async (_id,_before,after)=>after,(id,register)=>confirmed.push({id,register}));
  assert.deepEqual(confirmed.map(c=>c.id),['A','B']);
  const restored=prepare(confirmed.map(c=>target(c.id,100,c.register)),true);
  assert.deepEqual(restored.map(c=>c.after.entries[0]),inputs.map(t=>t.register.entries[0]));
});

test('exclusion remains possible after scope reduction makes blocked impact invalid',()=>{
  const changes=prepare([target('A',50),target('B',60)],false);
  assert.equal(changes.length,2);
  assert.equal(changes[0].after.entries[0].blockedStoryPoints,80);
  assert.equal(changes[0].after.entries[0].isAffectingDelivery,false);
});

test('partially confirmed inclusion retries only owners which need the change',()=>{
  const a=target('A'),b=target('B');
  const excluded=prepare([a,b],false)[0].after;
  const changes=prepare([target('A',100,excluded),b],false);
  assert.deepEqual(changes.map(c=>c.releaseId),['B']);
  assert.deepEqual(prepare([target('A',100,excluded),target('B',100,changes[0].after)],false),[]);
});

test('missing or archived linked entry prevents any inclusion command preparation',()=>{
  const a=target('A'),b=target('B');
  const archived=softDeleteImpact(b.register,impactId,actor,at,'archive-B');
  assert.throws(()=>prepare([a,target('B',100,archived)],false),/missing or archived/);
  assert.throws(()=>prepare([a,target('B',100,emptyImpactRegister())],false),/missing or archived/);
  assert.throws(()=>prepare([a,b],undefined),/must be specified/);
});
