import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateDeliveryImpact } from '../src/services/deliveryImpactSimulation.ts';

const base = {scopeStoryPoints:100,completedSprintPoints:[],
  baselineThroughputs:{optimistic:12,realistic:10,pessimistic:8}, periods:[]};
const run = (x={}) => simulateDeliveryImpact({...base,...x});
const realistic = (r,s) => r.points[s].realistic;

test('70 SP blocked after S3: unaffected delivery exhausts then flattens until S5', () => {
  const r=run({blockedScope:{start:3,end:5,blockedStoryPoints:70}});
  assert.deepEqual([0,1,2,3,4,5,6].map(i=>realistic(r,i)),[0,10,20,30,30,30,40]);
  assert.equal(r.completionSprints.realistic,12);
});
test('work not blocked continues until exhausted, including partial sprint',()=>{
  const r=run({blockedScope:{start:1,end:5,blockedStoryPoints:70}});
  assert.deepEqual([1,2,3,4,5,6].map(i=>realistic(r,i)),[10,20,30,30,30,40]);
});
test('partial-sprint resolution releases scope with proportional capacity',()=>{
  const r=run({blockedScope:{start:3,end:4.25,blockedStoryPoints:70}});
  assert.equal(realistic(r,4),30);
  assert.ok(Math.abs(realistic(r,5)-37.5)<1e-9);
});
test('starts mid-sprint: delivery before blockage is preserved, no reversal',()=>{
  const r=run({blockedScope:{start:3.5,end:5,blockedStoryPoints:70}});
  assert.equal(realistic(r,4),35);
  assert.equal(realistic(r,5),35);
  assert.equal(realistic(r,6),45);
});
test('completed sprint actuals preserved even if above nominal unblocked cap',()=>{
  const r=run({completedSprintPoints:[20,20,15],blockedScope:{start:1,end:5,blockedStoryPoints:70}});
  assert.deepEqual(r.points.slice(0,4).map(p=>p.realistic),[0,20,40,55]);
  assert.equal(realistic(r,4),55);
  assert.equal(realistic(r,5),55);
  assert.equal(realistic(r,6),65);
});
test('impact percentage combines with blocked scope without double-counting',()=>{
  const r=run({periods:[{start:3,end:5,deliveryAffectedPercent:40}],blockedScope:{start:3,end:5,blockedStoryPoints:70}});
  assert.equal(realistic(r,4),30);
  assert.equal(realistic(r,5),30);
  assert.equal(realistic(r,6),40);
});
test('each scenario uses its own velocity and availability ceiling',()=>{
  const r=run({blockedScope:{start:3,end:5,blockedStoryPoints:70}});
  assert.equal(r.points[4].optimistic,36);
  assert.equal(r.points[4].realistic,30);
  assert.equal(r.points[4].pessimistic,30);
});
test('invalid blocked work is rejected; no caller data modified',()=>{
  for(const x of [{start:-1,end:2,blockedStoryPoints:10},{start:3,end:3,blockedStoryPoints:10},{start:0,end:2,blockedStoryPoints:101},{start:0,end:2,blockedStoryPoints:-1}])
    assert.throws(()=>run({blockedScope:x}),/Invalid blocked scope/);
  const b={start:3,end:5,blockedStoryPoints:70}; run({blockedScope:b});
  assert.deepEqual(b,{start:3,end:5,blockedStoryPoints:70});
});
