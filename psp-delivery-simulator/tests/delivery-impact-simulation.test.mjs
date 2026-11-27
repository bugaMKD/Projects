import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateDeliveryImpact } from '../src/services/deliveryImpactSimulation.ts';
const base = {scopeStoryPoints:100, completedSprintPoints:[],
  baselineThroughputs:{optimistic:12,realistic:10,pessimistic:8},periods:[]};
const run=(changes={})=>simulateDeliveryImpact({...base,...changes});
const value=(result,s)=>result.points[s].realistic;

test('no impact uses unchanged scenario throughputs',()=>{
  const x=run();assert.equal(value(x,3),30);
  assert.deepEqual(x.completionSprints,{optimistic:9,realistic:10,pessimistic:13});
});
test('40% reduction in S4 and S5 shows slower line and new three-way completion',()=>{
  const x=run({periods:[{start:3,end:5,deliveryAffectedPercent:40}]});
  assert.equal(value(x,3),30);assert.equal(value(x,4),36);assert.equal(value(x,5),42);
  assert.equal(value(x,6),52);assert.equal(x.completionSprints.realistic,11);
  assert.equal(x.points[4].optimistic,43.2);
});
test('100% impact produces a flat segment then delivery resumes',()=>{
  const x=run({periods:[{start:3,end:5,deliveryAffectedPercent:100}]});
  assert.equal(value(x,3),30);assert.equal(value(x,4),30);assert.equal(value(x,5),30);assert.equal(value(x,6),40);
});
test('half-sprint impact produces fractional throughput change',()=>{
  const x=run({periods:[{start:3.2,end:3.5,deliveryAffectedPercent:100}]});
  assert.ok(Math.abs(value(x,4)-37)<1e-8);
});
test('completed sprints remain actual and only forecast from now changes',()=>{
  const input={completedSprintPoints:[8,12,5],periods:[{start:1,end:5,deliveryAffectedPercent:50}]};
  const x=run(input);
  assert.deepEqual(x.points.slice(0,4).map(p=>p.realistic),[0,8,20,25]);
  assert.equal(value(x,4),30);assert.equal(value(x,5),35);assert.equal(value(x,6),45);
});
test('overlapping impacts are rejected rather than guessed or added',()=>{
  assert.throws(()=>run({periods:[{start:3,end:5,deliveryAffectedPercent:30},{start:4,end:6,deliveryAffectedPercent:20}]}),/Overlapping/);
});
test('never mutates caller snapshots',()=>{
  const inp=structuredClone(base);run(inp);assert.deepEqual(inp,base);
});
test('future full blockage produces unforecastable finish within bounded horizon',()=>{
  const x=run({periods:[{start:0,end:1000,deliveryAffectedPercent:100}],maxForecastSprints:15});
  assert.equal(x.completionSprints.realistic,null);
});
