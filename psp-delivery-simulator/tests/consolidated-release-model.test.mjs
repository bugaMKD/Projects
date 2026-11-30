import test from 'node:test';
import assert from 'node:assert/strict';
import { validateConsolidatedDraft, validateConsolidatedRelease } from '../src/models/ConsolidatedRelease.ts';
const available = ['release-a','release-b','release-c'];
const draft = { name:'  Project Atlas  ', sourceReleaseIds:['release-a','release-b'] };
test('two saved individual releases are valid references', () => {
  assert.deepEqual(validateConsolidatedDraft(draft,available),{name:'Project Atlas',sourceReleaseIds:['release-a','release-b']});
});
test('rejects fewer than two and duplicate references', () => {
  assert.throws(() => validateConsolidatedDraft({...draft,sourceReleaseIds:['release-a']},available), /between 2 and 50/);
  assert.throws(() => validateConsolidatedDraft({...draft,sourceReleaseIds:['release-a','release-a']},available), /twice/);
});
test('cannot select arbitrary or consolidated IDs', () => {
  assert.throws(() => validateConsolidatedDraft({...draft,sourceReleaseIds:['release-a','a-consolidated-id']},available), /only existing individual/);
});
test('rejects invalid names and preserves source reference order', () => {
  assert.throws(() => validateConsolidatedDraft({...draft,name:'   '},available), /name/);
  assert.deepEqual(validateConsolidatedDraft({...draft,sourceReleaseIds:['release-c','release-a']},available).sourceReleaseIds,['release-c','release-a']);
});
test('validates the complete persisted model', () => {
  const model = {id:'c1',name:'Project Atlas',sourceReleaseIds:['release-a','release-b'],revision:1,
    createdAt:'2026-11-30T07:00:00Z',updatedAt:'2026-11-30T07:00:00Z'};
  assert.deepEqual(validateConsolidatedRelease(model),model);
  assert.throws(() => validateConsolidatedRelease({...model,revision:0}),/revision/);
  assert.throws(() => validateConsolidatedRelease({...model,sourceReleaseIds:['release-a']}),/references/);
});
