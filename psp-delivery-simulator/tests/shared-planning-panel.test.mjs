import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const s=readFileSync(new URL('../src/ReleaseWorkspace.tsx',import.meta.url),'utf8');
const css=readFileSync(new URL('../src/styles.css',import.meta.url),'utf8');

test('single shared planning panel contains capacity and full-width chart',()=>{
  const a=s.indexOf('className="panel psp-combined-planning"');
  const b=s.indexOf('className="panel psp-capacity-pane"',a);
  const c=s.indexOf('className="panel chart-panel psp-chart-pane"',b);
  const d=s.indexOf('aria-label="Capacity impact summary"',c);
  assert.ok(a>=0&&b>a&&c>b&&d>c);
  assert.match(s,/gridTemplateColumns:'minmax\(0, 1fr\) minmax\(0, 1fr\)'/);
  assert.match(s,/alignItems:'start'/);
});
test('capacity table starts expanded and can be independently collapsed',()=>{
  assert.match(s,/const \[teamCapacityOpen, setTeamCapacityOpen\] = useState\(true\)/);
  assert.match(s,/aria-expanded=\{teamCapacityOpen\}/);
  assert.match(s,/id="psp-future-capacity-content" hidden=\{!teamCapacityOpen\}/);
  assert.match(s,/className="psp-capacity-body"/);
  assert.match(s,/aria-label="Future team capacity table"/);
  assert.match(s,/capacityForm\.map/);
});
test('planning panes follow their content, team rows scroll and chart height is responsive',()=>{
  assert.match(css,/\.psp-release-workspace \.psp-planning-compare > \.panel/);
  assert.match(css,/min-height: 0; height: auto/);
  assert.doesNotMatch(s,/min-height: 440px/);
  assert.match(css,/max-height: 365px; overflow-y: auto/);
  assert.match(css,/@container \(max-width: 760px\)/);
  assert.match(css,/height: clamp\(260px, 37dvh, 500px\)/);
});
test('preserves unchanged saving and chart model',()=>{
  assert.equal((s.match(/onClick=\{saveDraft\}/g)||[]).length,1);
  assert.equal((s.match(/onClick=\{establish\}/g)||[]).length,1);
  assert.match(s,/buildEstablishedBaselineDataset\(established, completedActuals\)/);
  assert.match(s,/aria-label="Baseline status messages"/);
});
