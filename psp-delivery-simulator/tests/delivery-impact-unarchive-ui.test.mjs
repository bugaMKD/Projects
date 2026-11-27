import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const view=readFileSync(new URL('../src/components/DeliveryImpactPanel.tsx',import.meta.url),'utf8');
test('archived register exposes Unarchive and History',()=>{
 assert.match(view,/aria-label="Archived delivery impacts"/);
 assert.match(view,/Unarchive<\/button>/);
 assert.match(view,/restoreImpact\(old,entry.id,actor,at,auditId\)/);
 assert.match(view,/showHistory\(entry.id\)/);
});
