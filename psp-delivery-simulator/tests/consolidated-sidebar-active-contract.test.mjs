import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync('src/auth/CloudWorkspaceApp.tsx', 'utf8');
test('sidebar highlights Workspace for consolidated and individual workspaces', () => {
  assert.match(src, /navigation\.tab === 'workspace' \|\| consolidatedWorkspaceOpen \? 'psp-sidebar__item--active'/);
  assert.match(src, /navigation\.tab === 'workspace' \|\| consolidatedWorkspaceOpen \? 'page' : undefined/);
});
test('sidebar highlights Release Management only when consolidated workspace is closed', () => {
  assert.match(src, /navigation\.tab === 'management' && !consolidatedWorkspaceOpen \? 'psp-sidebar__item--active'/);
  assert.match(src, /navigation\.tab === 'management' && !consolidatedWorkspaceOpen \? 'page' : undefined/);
});
