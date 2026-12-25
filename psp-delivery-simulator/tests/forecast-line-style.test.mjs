import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source=readFileSync(new URL('../src/ReleaseWorkspace.tsx',import.meta.url),'utf8');
const line = name => {
  const result=source.split('\n').find(l=>l.includes('<Line name="'+name+'"'));
  assert.ok(result, 'Missing line '+name);
  return result;
};

test('BL and CF share scenario colours; established BL is dotted and CF solid', () => {
  for(const [scenario,colour] of [['Optimistic','#19986f'],['Realistic','#3778e6'],['Pessimistic','#d79b34']]) {
    const baseline=line('BL '+scenario), current=line('CF '+scenario);
    assert.ok(baseline.includes('stroke="'+colour+'"'));
    assert.ok(current.includes('stroke="'+colour+'"'));
    assert.ok(baseline.includes("strokeDasharray={established ? '2 5' : undefined}"));
    assert.ok(baseline.includes('strokeLinecap="round"'));
    assert.doesNotMatch(current,/strokeDasharray/);
    const completion=source.split('\n').find(l=>l.includes("label:'CF "+scenario+"'"));
    assert.ok(completion?.includes("color:'"+colour+"'"));
  }
});

test('separate scopes use the same red; BL scope dotted only when distinct and actuals still solid', () => {
  const baseline=source.split('\n').find(l=>l.includes("name={scopeChanged ? 'BL scope' : 'Release scope'}"));
  assert.ok(baseline?.includes('stroke="#dc2626"'));
  assert.ok(baseline?.includes("strokeDasharray={scopeChanged ? '2 5' : undefined}"));
  assert.ok(line('Current scope').includes('stroke="#dc2626"'));
  assert.doesNotMatch(line('Current scope'),/strokeDasharray/);
  assert.doesNotMatch(line('Actual delivered'),/strokeDasharray/);
});
