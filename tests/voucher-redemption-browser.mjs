// Use the real Supabase client so a non-2xx response goes through FunctionsHttpError.
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false, envDir: false, server: { host: '127.0.0.1', hmr: false },
  define: {
    'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://voucher.invalid'),
    'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('fixture'),
  },
  plugins: [{
    name: 'voucher-redemption-fixtures',
    enforce: 'pre',
    load(id) {
      if (id.endsWith('/context/AuthContext.tsx')) return 'export const useAuth = () => ({ user: null });';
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
    const actions = [];
    page.on('pageerror', error => errors.push(error.message));
    const pending = 'This voucher is waiting for payment confirmation. If the purchaser has already paid, please contact Bendigo Flying Club with the receipt. Don’t pay again.';
    let reply = { status: 409, json: { error: pending } };
    await page.route('**/*', route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.hostname === '127.0.0.1') return route.continue();
      if (url.hostname !== 'voucher.invalid') return route.abort();
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (url.pathname === '/rest/v1/trial_voucher_shop_settings' && request.method() === 'GET') {
        return route.fulfill({ headers, json: { content: {}, revision: 1 } });
      }
      if (url.pathname !== '/functions/v1/trial-voucher-public') return route.abort();
      actions.push(request.postDataJSON().action);
      return route.fulfill({ headers, ...reply });
    });
    await page.goto(server.resolvedUrls.local[0] + 'tests/fixtures/voucher-redemption.html?code=BFC-TEST-TEST-TEST');
    const alert = page.getByRole('alert');
    const input = page.getByRole('textbox', { name: 'Voucher code' });
    const button = page.getByRole('button', { name: 'Check voucher' });
    const press = () => mobile ? button.tap() : button.click();
    const details = page.getByRole('heading', { name: 'Your contact details' });
    await expect(alert).toHaveText(pending);
    await expect(input).toHaveAccessibleDescription(pending);
    await expect(details).toHaveCount(0);
    assert.ok(await alert.evaluate(el => el.getBoundingClientRect().right <= window.innerWidth));
    for (const [status, message, expected] of [
      [404, 'Voucher code was not found', 'Voucher code was not found'],
      [410, 'This voucher has expired', 'This voucher has expired'],
      [500, 'private server details', 'We couldn’t check this voucher'],
    ]) {
      await input.fill('BFC-TEST-TEST-' + status);
      await expect(alert).toHaveCount(0);
      reply = { status, json: { error: message } };
      await press();
      await expect(alert).toContainText(expected);
      await expect(details).toHaveCount(0);
    }
    await expect(page.locator('body')).not.toContainText('private server details');
    reply = { status: 200, json: { voucher: {
      code: 'BFC-TEST-TEST-PAID', status: 'issued', product: { name: 'Demo', durationMinutes: 40 },
    } } };
    await input.fill('BFC-TEST-TEST-PAID');
    await press();
    await expect(details).toBeVisible();
    await expect(alert).toHaveCount(0);
    await input.fill('');
    await expect(details).toHaveCount(0);
    await press();
    await expect(alert).toHaveText('Enter your voucher code.');
    assert.deepEqual(actions, Array(5).fill('verify'));
    assert.deepEqual(errors, []);
    console.log(width, 'pending, unknown, expired, server failure, issued and empty code passed');
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
