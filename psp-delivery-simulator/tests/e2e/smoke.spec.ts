import { test, expect } from './environment';

test('PSP local workspace opens in Chromium without remote requests', async ({ page, blockedRequests }) => {
  await page.goto('/?local-workspace=1');
  await expect(page.getByRole('heading', { name: 'Release Management', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '+ New Release', exact: true })).toBeVisible();
  expect(blockedRequests).toEqual([]);
});
