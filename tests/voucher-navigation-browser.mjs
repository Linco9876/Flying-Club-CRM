// Exercise the real sidebar, search and role rules without a live user or provider.
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false, envDir: false, server: { host: '127.0.0.1', hmr: false },
  plugins: [{
    name: 'voucher-navigation-fixtures',
    enforce: 'pre',
    load(id) {
      if (id.endsWith('/context/AuthContext.tsx')) return `
        const roles = new URLSearchParams(location.search).get('roles').split(',');
        const user = { id: 'fixture', role: roles[0], roles };
        export const useAuth = () => ({ user });`;
      if (id.endsWith('/hooks/useSettings.ts')) return 'export const useOrganisationSettings = () => ({ settings: {} });';
      if (id.endsWith('/lib/supabase.ts')) return `
        const chain = {
          select() { return this }, ilike() { return this }, eq() { return this },
          or() { return this }, order() { return this }, limit: () => ({ data: [] }),
        };
        export const supabase = { from: () => chain };`;
    },
  }],
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  for (const width of [1280, 375]) {
    const mobile = width < 600;
    const page = await browser.newPage({ viewport: { width, height: 860 }, isMobile: mobile, hasTouch: mobile });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const button = name => page.getByRole('button', { name, exact: true });
    const press = locator => mobile ? locator.tap() : locator.click();
    for (const [roles, mode] of [
      ['admin', 'vouchers'], ['admin', 'cards'], ['admin', 'disabled'], ['admin', 'loading'],
      ['admin', 'offline'], ['pilot,admin', 'xero'], ['pilot', 'cards'], ['instructor', 'vouchers'],
    ]) {
      await page.goto(server.resolvedUrls.local[0] + 'tests/fixtures/voucher-navigation.html?roles=' + roles + '&mode=' + mode);
      const admin = roles.split(',').includes('admin');
      if (mobile) await press(button('Open navigation menu'));
      await expect(button(mobile ? 'Close navigation menu' : 'Home')).toBeVisible();
      const item = button('Gift Vouchers');
      await expect(item).toHaveCount(admin ? 1 : 0);
      if (admin) {
        await press(item);
        assert.equal(await page.evaluate(() => window.selected), 'gift-vouchers');
      } else if (mobile) await press(button('Close navigation menu'));
      await press(button('Search portal'));
      const input = page.getByRole('combobox');
      await input.fill('balance and payments');
      await expect(page.getByRole('option', { name: /Balance and payments/ }))
        .toHaveCount(['cards', 'vouchers', 'xero'].includes(mode) ? 1 : 0);
      await input.fill('gift vouchers');
      const result = page.getByRole('option', { name: /Gift vouchers/ });
      await expect(result).toHaveCount(admin ? 1 : 0);
      if (admin) {
        await press(result);
        await expect(page).toHaveURL(/\/gift-vouchers$/);
      }
      console.log(width, roles, mode, 'passed');
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
