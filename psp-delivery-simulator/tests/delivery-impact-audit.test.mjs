import test from 'node:test';
import assert from 'node:assert/strict';
import { createImpact, emptyImpactRegister, historyForImpact, setImpactFlags, softDeleteImpact, updateImpact } from '../src/models/DeliveryImpactAudit.ts';

const draft = { title:'External API', category:'dependency', mechanism:'throughput', start:'3', end:'7', value:'40', notes:'Team assumption', externalUrl:'' };
const actor='Local user (unverified)';
const timestamp='2026-11-27T13:00:00.000Z';
const created=()=>createImpact(emptyImpactRegister(),draft,100,'impact-1',actor,timestamp,'audit-1');

test('create sets independent flags and produces one immutable snapshot',()=>{
 const state=created(); assert.equal(state.entries[0].isActive,true); assert.equal(state.entries[0].isDeleted,false); assert.equal(state.entries[0].isAffectingDelivery,true);
 assert.equal(state.audit.length,1); assert.equal(state.audit[0].action,'created'); assert.equal(state.audit[0].version,1); assert.ok(Object.isFrozen(state.audit[0].snapshot));
});
test('edit preserves ID and appends snapshot while retaining previous snapshot',()=>{
 const original=created(); const next=updateImpact(original,'impact-1',{...draft,value:'20',end:'5.3'},100,{isActive:false,isAffectingDelivery:true},actor,timestamp,'audit-2');
 assert.equal(original.entries[0].deliveryAffectedPercent,40); assert.equal(next.entries[0].deliveryAffectedPercent,20); assert.equal(next.entries[0].isActive,false);
 assert.equal(next.audit.length,2); assert.equal(next.audit[0].snapshot.deliveryAffectedPercent,40); assert.equal(next.audit[1].snapshot.deliveryAffectedPercent,20);
 assert.equal(next.audit[1].snapshot.end,5.3); assert.equal(next.audit[1].version,2);
});
test('no-op edit and no-op status change do not add audit events',()=>{
 const original=created(); const same=updateImpact(original,'impact-1',draft,100,{isActive:true,isAffectingDelivery:true},actor,timestamp,'audit-2');
 assert.strictEqual(same,original);
 assert.strictEqual(setImpactFlags(original,'impact-1',{isActive:true},actor,timestamp,'audit-3'),original);
});
test('marking resolved does not turn off forecast inclusion or change impact end',()=>{
 const changed=setImpactFlags(created(),'impact-1',{isActive:false},actor,timestamp,'audit-2');
 assert.equal(changed.entries[0].isActive,false); assert.equal(changed.entries[0].isAffectingDelivery,true); assert.equal(changed.entries[0].end,7);
});
test('forecast inclusion flag does not change resolution status',()=>{
 const changed=setImpactFlags(created(),'impact-1',{isAffectingDelivery:false},actor,timestamp,'audit-2');
 assert.equal(changed.entries[0].isActive,true); assert.equal(changed.entries[0].isAffectingDelivery,false);
});
test('soft delete retains record and history, but excludes from forecast',()=>{
 const state=softDeleteImpact(created(),'impact-1',actor,timestamp,'audit-2');
 assert.equal(state.entries.length,1); assert.equal(state.entries[0].isDeleted,true); assert.equal(state.entries[0].isAffectingDelivery,false);
 assert.equal(state.audit.length,2); assert.equal(state.audit[1].action,'deleted'); assert.equal(state.audit[1].snapshot.isDeleted,true);
 assert.throws(()=>softDeleteImpact(state,'impact-1',actor,timestamp,'audit-3'),/not found/);
});
test('invalid edit does not mutate prior register',()=>{
 const state=created(); assert.throws(()=>updateImpact(state,'impact-1',{...draft,value:'101'},100,{isActive:true,isAffectingDelivery:true},actor,timestamp,'audit-2'),/between/);
 assert.equal(state.audit.length,1);
});
test('history is newest first, with no audit-event mutation',()=>{
 let state=created(); state=setImpactFlags(state,'impact-1',{isAffectingDelivery:false},actor,timestamp,'audit-2');
 assert.deepEqual(historyForImpact(state,'impact-1').map(e=>e.version),[2,1]);
 assert.ok(Object.isFrozen(state.audit[0]));
});
