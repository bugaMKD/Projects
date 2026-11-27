import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDeliveryImpactChart } from '../src/services/deliveryImpactChart.ts';

const baseline = {
  chartData: Array.from({length:16},(_,i)=>({sprintNumber:i,sprint:i?'S'+i:'Start',scope:100,optimistic:Math.min(100,12*i),realistic:Math.min(100,10*i),pessimistic:Math.min(100,8*i),actual:i?null:0})),
  forecastStatus:'forecastable',
  scenarioThroughputs:{optimistic:12,realistic:10,pessimistic:8},
};
const impact = (flags={})=>({id:'i',title:'Delay',category:'dependency',mechanism:'throughput',start:3,end:5,deliveryAffectedPercent:40,blockedStoryPoints:null,notes:'',externalUrl:null,isActive:true,isDeleted:false,isAffectingDelivery:true,...flags});
test('resolved but forecast-included item retains its defined impact',()=>{
 const result=buildDeliveryImpactChart(baseline,100,[],[impact({isActive:false})]);
 assert.equal(result.error,null); assert.equal(result.chartData[5].simulatedRealistic,42);
});
test('unresolved but not forecast-included item has no simulated series',()=>{
 const result=buildDeliveryImpactChart(baseline,100,[],[impact({isAffectingDelivery:false})]);
 assert.equal(result.error,null); assert.equal(result.completionSprints,null);
 assert.ok(result.chartData.every(p=>p.simulatedRealistic===null));
});
test('soft deleted item is excluded, regardless of other flag states',()=>{
 const result=buildDeliveryImpactChart(baseline,100,[],[impact({isDeleted:true,isAffectingDelivery:true})]);
 assert.equal(result.completionSprints,null);
});
