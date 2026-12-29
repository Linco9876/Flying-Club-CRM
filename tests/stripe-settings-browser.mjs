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
    const xeroCalls = [];
    const xero = { configured: false, connected: false, callbackUrl: 'https://stripe.invalid/functions/v1/xero-connect' };
    let failVerification = true;
    const denied = 'Stripe denied access to events (403). Check the restricted key’s read permissions and IP restrictions in Stripe Workbench.';
    const errors = [];
    const account = { id: 'acct_demo', name: 'Test club' };
    const status = { configured: false, direct: true, connected: false, stripeMode: 'live',
      callbackUrl: 'https://stripe.invalid/functions/v1/stripe-connect', voucherCheckoutEnabled: false };
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const request = route.request();
      if (new URL(request.url()).origin === origin) return route.continue();
      if (request.url() === 'https://stripe.invalid/functions/v1/xero-connect') {
        xeroCalls.push(request.postDataJSON().action);
        return route.fulfill({ json: xero });
      }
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
    const checkGuidance = async () => assert.doesNotMatch(await page.locator('body').innerText(),
      /setup instructions|stripe.invalid|acct_demo|webhook|workbench|credentials|restricted key|supabase|oauth|client id|callback url/i);
    await page.getByText(/Stripe is unavailable/).waitFor();
    await checkGuidance();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    Object.assign(status, { configured: true, activeModeConfigured: true, activeWebhookConfigured: true, paymentsConfigured: true });
    await page.reload();
    await connect.waitFor();
    await connect.click();
    await page.getByRole('alert').waitFor();
    assert.equal(await page.getByRole('alert').innerText(), 'Stripe could not verify the club account. Refresh and try again. If this continues, contact support.');
    await checkGuidance();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    assert(!calls.some(c => c.action === 'connect-direct'));
    failVerification = false;
    for (const accept of [false, true]) {
      page.once('dialog', async dialog => {
        assert(dialog.message().includes('Test club (ending in demo)'));
        assert(dialog.message().includes('No payment will be taken.'));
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
    await checkGuidance();
    assert(!(await page.getByLabel('Enable voucher checkout').isChecked()));
    assert.deepEqual(calls.filter(c => c.action !== 'status'), [
      { action: 'check-direct' }, { action: 'check-direct' }, { action: 'check-direct' },
      { action: 'connect-direct', expectedAccountId: account.id, confirm: true },
    ]);
    Object.assign(status, { direct: false, connected: false, hasClientId: true, stripeMode: 'test' });
    await page.reload();
    await page.getByRole('button', { name: 'Connect Stripe', exact: true }).waitFor();
    await checkGuidance();
    await page.goto(url + '?xero');
    const linkXero = page.getByRole('button', { name: 'Connect Xero', exact: true });
    await page.getByText(/Xero is unavailable/).waitFor();
    assert(await linkXero.isDisabled());
    await checkGuidance();
    xero.configured = true;
    await page.reload();
    await page.getByText('Ready to connect').waitFor();
    assert(await linkXero.isEnabled());
    await page.getByText('Xero sync queue', { exact: true }).waitFor();
    await checkGuidance();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    assert.deepEqual(xeroCalls, ['status', 'status']);
    assert.deepEqual(errors, []);
    console.log('Verified Stripe, voucher pause and Xero connection guidance at',width);
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
