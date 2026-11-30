import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = file => readFileSync(new URL(file,import.meta.url),'utf8');
const sql=read('../supabase/migrations/20261130090000_consolidated_releases.sql');
const repo=read('../src/repositories/SupabaseConsolidatedReleaseRepository.ts');
const ui=read('../src/components/ConsolidatedReleaseManagement.tsx');
test('membership references only owned individual releases', () => {
  assert.match(sql, /foreign key \(owner_id, source_release_id\)/);
  assert.match(sql, /references public\.psp_releases\(owner_id, id\) on delete restrict/);
  assert.doesNotMatch(sql,/references public\.psp_consolidated_releases\(owner_id, source_release_id\)/);
});
test('no direct client writes; only transactional authenticated RPCs', () => {
  assert.match(sql,/enable row level security/g);
  assert.match(sql,/grant select on public\.psp_consolidated_members to authenticated/);
  assert.match(sql,/security definer/g);
  assert.match(sql,/p_expected_revision is distinct from v_previous\.revision/);
  assert.match(repo,/rpc\('psp_save_consolidated_release'/);
  assert.match(repo,/rpc\('psp_delete_consolidated_release'/);
  assert.doesNotMatch(repo,/\.insert\(/);
  assert.doesNotMatch(repo,/\.update\(/);
  assert.doesNotMatch(repo,/\.delete\(/);
});
test('management is additive; only saved references', () => {
  assert.match(ui,/Consolidated Release Management/);
  assert.match(ui, /Delivery Overview/);
  assert.match(ui, /Configuration/);
  assert.match(ui,/Create Consolidated Release/);
  assert.match(ui,/Save Consolidated Release/);
  assert.doesNotMatch(ui,/buildReleaseChartDataset|establishBaseline|replaceReleaseActuals/);
});
