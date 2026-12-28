// Run with node tests/stripe-settings-browser.mjs. All provider calls are mocked.
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false, envDir: false, server: { host: '127.0.0.1', hmr: false },
  define: {
    'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://stripe.invalid'),
    'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('fixture'),
  },
});
let browser;
try {
  await server.listen();
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  for (const width of [1280, 375, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 860 }, isMobile: width < 600, hasTouch: width < 600 });
    page.setDefaultTimeout(5000);
    const calls = [];
    let failVerification = true;
    const denied = 'Stripe denied access to events (403). Check the restricted key’s read permissions and IP restrictions in Stripe Workbench.';
    const errors = [];
    const account = { id: 'acct_demo', name: 'Test club', verifiedUpdate: Math.floor(Date.now() / 1000) };
    const status = { configured: false, direct: true, connected: false, stripeMode: 'live',
      callbackUrl: 'https://stripe.invalid/functions/v1/stripe-connect', voucherCheckoutEnabled: false };
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const request = route.request();
      if (new URL(request.url()).origin === origin) return route.continue();
      if (request.url() !== 'https://stripe.invalid/functions/v1/stripe-connect') return route.abort();
      const body = request.postDataJSON();
      calls.push(body);
      if (body.action === 'check-direct' && failVerification) {
        return route.fulfill({ status: 409, json: { error: denied } });
      }
      if (body.action === 'check-direct') return route.fulfill({ json: { account } });
      if (body.action === 'connect-direct') Object.assign(status, { connected: true, accountId: account.id, livemode: true });
      return route.fulfill({ json: status });
    });
    const url = origin + '/tests/fixtures/stripe-settings-preview.html';
    const connect = page.getByRole('button', { name: 'Verify and connect Stripe' });
    await page.goto(url, { timeout: 30000 });
    await connect.waitFor();
    assert(await connect.isDisabled());
    await page.getByText('Setup instructions').click();
    await page.getByText('https://stripe.invalid/functions/v1/trial-voucher-stripe-webhook').waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    Object.assign(status, { configured: true, activeModeConfigured: true, activeWebhookConfigured: true, paymentsConfigured: true });
    await page.reload();
    await connect.waitFor();
    await connect.click();
    await page.getByRole('alert').waitFor();
    assert.equal(await page.getByRole('alert').innerText(), denied);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    assert(!calls.some(c => c.action === 'connect-direct'));
    failVerification = false;
    for (const accept of [false, true]) {
      page.once('dialog', async dialog => {
        assert(dialog.message().includes('Test club (acct_demo)'));
        assert(dialog.message().includes('last 30 days'));
        await (accept ? dialog.accept() : dialog.dismiss());
      });
      await connect.click();
      await page.getByRole('alert').waitFor({ state: 'detached' });
      if (!accept) {
        await page.waitForFunction(() => [...document.querySelectorAll('button')].some(b => !b.disabled && b.innerText.includes('Verify and connect Stripe')));
        assert(!calls.some(c => c.action === 'connect-direct'));
      }
    }
    await page.getByText('Stripe is connected', { exact: true }).waitFor();
    assert(!(await page.getByLabel('Enable voucher checkout').isChecked()));
    assert.deepEqual(calls.filter(c => c.action !== 'status'), [
      { action: 'check-direct' }, { action: 'check-direct' }, { action: 'check-direct' },
      { action: 'connect-direct', expectedAccountId: account.id, confirm: true },
    ]);
    Object.assign(status, { direct: false, connected: false, hasClientId: true, stripeMode: 'test' });
    await page.reload();
    await page.getByRole('button', { name: 'Connect Stripe', exact: true }).waitFor();
    assert.deepEqual(errors, []);
    console.log('Verified missing credentials, cancel, connect, voucher pause and platform setup at',width);
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
