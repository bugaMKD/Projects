import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../src/components/DeliveryImpactPanel.tsx', import.meta.url), 'utf8');

test('register is compact by default, while add/edit form is conditional', () => {
  assert.match(source, /useState<'closed' \| 'add' \| 'edit'>\('closed'\)/);
  assert.match(source, /formMode !== 'closed'/);
  assert.match(source, /setFormMode\('add'\)/);
  assert.match(source, /setFormMode\('edit'\)/);
  assert.match(source, /onClick=\{resetForm\}/);
});
test('register still contains status, forecast inclusion, archive, and audit controls', () => {
  for (const token of ['isActive', 'isDeleted', 'isAffectingDelivery', 'setImpactFlags', 'softDeleteImpact', 'historyForImpact', 'Audit history', 'Show', 'History', 'Archive']) {
    assert.ok(source.includes(token), `Missing ${token}`);
  }
});
test('step 4.3 does not change audit model or chart contract', () => {
  assert.match(source, /onEntriesChange\?\./);
  assert.match(source, /createImpact\(/);
  assert.match(source, /updateImpact\(/);
  assert.match(source, /setRegister\(next\)/);
  assert.match(source, /Session-only snapshots/);
});
