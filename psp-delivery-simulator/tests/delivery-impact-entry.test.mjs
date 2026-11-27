import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDeliveryImpactEntry } from '../src/models/DeliveryImpactEntry.ts';
const draft={title:' External API ',category:'dependency',mechanism:'throughput',start:'3',end:'5.5',value:'40',notes:' Waiting for vendor ',externalUrl:'https://dev.azure.com/org/project/_workitems/edit/12'};
const parse=(changes={})=>parseDeliveryImpactEntry({...draft,...changes},'impact-1',100);
test('creates a user-described percentage delivery impact with fractional boundaries',()=>{
 const x=parse();assert.equal(x.title,'External API');assert.equal(x.start,3);assert.equal(x.end,5.5);assert.equal(x.deliveryAffectedPercent,40);assert.equal(x.blockedStoryPoints,null);assert.equal(x.notes,'Waiting for vendor');
});
test('supports blocked scope without treating it as a percentage',()=>{
 const x=parse({mechanism:'blockedScope',value:'70'});assert.equal(x.blockedStoryPoints,70);assert.equal(x.deliveryAffectedPercent,null);
});
test('accepts all categories and optional empty link',()=>{
 for(const category of ['dependency','risk','impediment'])assert.equal(parse({category,externalUrl:''}).category,category);
 assert.equal(parse({externalUrl:''}).externalUrl,null);
});
test('requires a description and valid ordered sprint boundaries',()=>{
 assert.throws(()=>parse({title:' '}),/Description/);assert.throws(()=>parse({start:'5',end:'5'}),/resolution/);
 assert.throws(()=>parse({start:'-1'}),/resolution/);assert.throws(()=>parse({start:''}),/resolution/);
});
test('validates the impact percentage and blocked SP against scope',()=>{
 assert.throws(()=>parse({value:'101'}),/0 and 100/);assert.throws(()=>parse({mechanism:'blockedScope',value:'101'}),/release scope/);
 assert.throws(()=>parse({value:'-1'}),/valid impact/);
});
test('rejects unsafe external protocols and accepts HTTPS Jira/Azure DevOps',()=>{
 assert.throws(()=>parse({externalUrl:'javascript:alert(1)'}),/https/);
 assert.equal(parse({externalUrl:'https://jira.example.com/browse/PSP-5'}).externalUrl,'https://jira.example.com/browse/PSP-5');
});
test('does not mutate the form, baseline or caller input',()=>{
 const original=structuredClone(draft);parseDeliveryImpactEntry(draft,'impact-2',100);assert.deepEqual(draft,original);
});
