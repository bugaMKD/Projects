import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { identifyEnvironment } from '../src/services/EnvironmentIdentification.ts';

const dev = 'https://dlxcwkeroaaksuawrnyy.supabase.co';
const prod = 'https://wfhjdbhuxhinbqdowwav.supabase.co';
for (const [label, value, expected] of [
  ['DEV', dev, 'DEV'], ['PROD', prod, 'PROD'],
  ['DEV trailing slash', dev+'/', 'DEV'], ['PROD trailing slash', prod+'/', 'PROD'],
  ['whitespace', '  '+dev+'  ', 'DEV'], ['unknown project', 'https://other.supabase.co', 'UNKNOWN'],
  ['undefined', undefined, 'UNKNOWN'], ['null', null, 'UNKNOWN'], ['empty', '', 'UNKNOWN'],
  ['invalid', 'not a url', 'UNKNOWN'], ['HTTP', dev.replace('https:', 'http:'), 'UNKNOWN'],
  ['lookalike', dev+'.example.com', 'UNKNOWN'], ['user info', dev+'@example.com', 'UNKNOWN'],
  ['path', dev+'/rest/v1', 'UNKNOWN'], ['query', dev+'?x=1', 'UNKNOWN'],
  ['fragment', dev+'#x', 'UNKNOWN'], ['explicit port', dev+':443', 'UNKNOWN'],
]) {
  test(`environment identification: ${label}`, () => assert.equal(identifyEnvironment(value), expected));
}
const workspace = readFileSync(new URL('../src/auth/CloudWorkspaceApp.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/pspSidebar.css', import.meta.url), 'utf8');
test('sidebar uses the configured Supabase URL and hides badge in PROD', () => {
  assert.match(workspace, /identifyEnvironment\(import\.meta\.env\.VITE_SUPABASE_URL\)/);
  assert.match(workspace, /\{environment !== 'PROD' && \(/);
});
test('DEV and UNKNOWN labels are accessible and independent of sidebar expansion', () => {
  const badge = workspace.match(/\{environment !== 'PROD' && \([\s\S]*?\n      \)\}/)?.[0];
  assert.ok(badge);
  assert.match(badge, /\{environment\}/);
  assert.match(badge, /Development environment/);
  assert.match(badge, /Unknown environment/);
  assert.doesNotMatch(badge, /sidebarOpen/);
  assert.match(css, /\.psp-shell--collapsed \.psp-sidebar__environment-badge\{/);
});
