import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/pspButtonStates.css', import.meta.url), 'utf8');
const entry = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');

test('6.2: global button states loaded from application entry', () => {
  assert.match(entry, /import '\.\/pspButtonStates\.css';/);
});

test('6.2: disabled states do not depend on a component-specific class', () => {
  assert.match(css, /button:disabled\s*\{/);
  assert.match(css, /cursor:\s*not-allowed\s*!important/);
  assert.match(css, /button:disabled:not\(\.psp-sidebar__item\)/);
});

test('6.2: hover affects enabled buttons only and keyboard focus stays visible', () => {
  assert.match(css, /button:not\(:disabled\):hover/);
  assert.match(css, /button:focus-visible/);
});
