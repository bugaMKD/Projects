import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertE2eEnvironment, assertE2eSupabaseRequestUrl } from '../src/services/E2eEnvironmentGuard.ts';

const dev = 'https://dlxcwkeroaaksuawrnyy.supabase.co';
const prod = 'https://wfhjdbhuxhinbqdowwav.supabase.co';
const key = 'sb_publishable_test_only';
for (const [label, url] of [['DEV', dev], ['trailing slash', dev+'/'], ['whitespace', ' '+dev+' ']]) {
  test(`E2E preflight allows ${label}`, () => assert.doesNotThrow(() => assertE2eEnvironment(url, key)));
}
for (const [label, url] of [['PROD', prod], ['unknown', 'https://other.supabase.co'], ['missing', undefined], ['empty', ''], ['invalid', 'invalid'], ['HTTP', dev.replace('https:', 'http:')], ['lookalike', dev+'.example.com'], ['userinfo', dev+'@example.com'], ['path', dev+'/rest/v1'], ['query', dev+'?x=1'], ['port', dev+':443']]) {
  test(`E2E preflight blocks ${label}`, () => assert.throws(() => assertE2eEnvironment(url, key), /E2E blocked/));
}
for (const [label, value] of [['missing', undefined], ['empty', ''], ['secret', 'sb_secret_fake'], ['legacy', 'eyJfake'], ['prefix only', 'sb_publishable_'], ['internal whitespace', 'sb_publishable_a b']]) {
  test(`E2E preflight blocks ${label} key`, () => assert.throws(() => assertE2eEnvironment(dev, value), /E2E blocked/));
}
for (const path of ['/auth/v1/token?grant_type=password', '/rest/v1/psp_releases', '/rest/v1/rpc/psp_save_consolidated_release']) {
  test(`E2E request allows DEV ${path}`, () => assert.doesNotThrow(() => assertE2eSupabaseRequestUrl(dev+path)));
}
for (const [label, value] of [['PROD', prod+'/rest/v1/psp_releases'], ['unknown', 'https://other.supabase.co/rest/v1'], ['lookalike', dev+'.example.com/rest/v1'], ['userinfo', dev+'@example.com/rest/v1'], ['HTTP', dev.replace('https:', 'http:')], ['missing', undefined], ['relative', '/rest/v1'], ['port', dev+':443/rest/v1']]) {
  test(`E2E request blocks ${label}`, () => assert.throws(() => assertE2eSupabaseRequestUrl(value), /E2E blocked/));
}
test('guard errors do not expose supplied keys', () => {
  assert.throws(() => assertE2eEnvironment(dev, 'sb_secret_sensitive'), error => !error.message.includes('sb_secret_sensitive'));
});
