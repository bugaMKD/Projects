import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const sql = readFileSync(new URL('../supabase/migrations/20261127160000_delivery_impact_audit.sql', import.meta.url), 'utf8');
const repo = readFileSync(new URL('../src/repositories/SupabaseDeliveryImpactRepository.ts', import.meta.url), 'utf8');

test('impact state and audit are release-scoped, with a composite release FK', () => {
  assert.match(sql, /create table public\.psp_delivery_impacts/);
  assert.match(sql, /create table public\.psp_delivery_impact_audit/);
  assert.match(sql, /foreign key \(owner_id, release_id\) references public\.psp_releases\(owner_id, id\)/);
  assert.match(sql, /foreign key \(owner_id, release_id, impact_id\)/);
});
test('auditing occurs in same transaction as impact update', () => {
  assert.match(sql, /create function public\.psp_apply_delivery_impact/);
  assert.match(sql, /security definer/);
  assert.match(sql, /insert into public\.psp_delivery_impact_audit/);
  assert.match(sql, /for update/);
  assert.match(sql, /p_expected_revision is distinct from v_old\.revision/);
});
test('authenticated clients may read but cannot directly write or edit audit history', () => {
  assert.match(sql, /enable row level security/g);
  assert.match(sql, /revoke all on public\.psp_delivery_impact_audit from public, anon, authenticated/);
  assert.match(sql, /grant select on public\.psp_delivery_impact_audit to authenticated/);
  assert.match(sql, /grant execute on function public\.psp_apply_delivery_impact.*to authenticated/);
  assert.doesNotMatch(sql, /create policy .*for update to authenticated/);
});
test('archive and restore change isDeleted only', () => {
  assert.match(sql, /jsonb_set\(v_old\.payload, '\{isDeleted\}', 'true'::jsonb\)/);
  assert.match(sql, /jsonb_set\(v_old\.payload, '\{isDeleted\}', 'false'::jsonb\)/);
});
test('client never writes impact and audit separately', () => {
  assert.match(repo, /\.rpc\('psp_apply_delivery_impact'/);
  assert.doesNotMatch(repo, /\.insert\(/);
  assert.doesNotMatch(repo, /\.update\(/);
  assert.match(repo, /ImpactConflictError/);
});
