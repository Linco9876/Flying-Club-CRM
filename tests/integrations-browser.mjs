// Local settings tab with fictional responses. No provider or user session is used.
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
const server = await createServer({
  configFile: false,
  envDir: false,
  server: { host: '127.0.0.1', hmr: false },
  plugins: [
    {
      name: 'settings-isolated-context',
      enforce: 'pre',
      load(id) {
        if (id.endsWith('/context/AuthContext.tsx'))
          return "export const useAuth = () => ({user:{roles:[new URLSearchParams(location.search).has('member') ? 'pilot' : 'admin']}})";
        if (id.endsWith('/lib/xeroReadCache.ts'))
          return "export const clearXeroReadCache=()=>{}; export const readXeroReference=async()=>({accounts:[{accountId:'sales',code:'280',name:'Flight training',type:'REVENUE',status:'ACTIVE'}]});";
      },
    },
  ],
  define: {
    'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://settings.invalid'),
    'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('fixture'),
  },
});
const errors = [];
let browser;
try {
  await server.listen();
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  for (const width of [1080, 375, 320]) {
    const page = await browser.newPage({
      viewport: { width, height: 840 },
      isMobile: width < 600,
      hasTouch: width < 600,
    });
    page.setDefaultTimeout(6500);
    page.on('pageerror', (e) => {
      errors.push(e.message);
      console.log(e.message.slice(0, 180));
    });
    const calls = [];
    let failStatus = false;
    const account = { configured: true, connected: true, connectedAt: '2026-12-06T00:00:00Z' };
    const xero = {
      ...account,
      tenantName: 'Bendigo Flying Club',
      postingEnabled: true,
      scope:
        'accounting.contacts accounting.invoices accounting.payments accounting.settings accounting.banktransactions accounting.manualjournals offline_access',
      syncSettings: { revenue_account_code: '280', tax_type: 'OUTPUT', flight_invoice_due_days: 7 },
    };
    const stripe = {
      ...account,
      direct: true,
      stripeMode: 'live',
      accountId: 'acct_demo',
      paymentsConfigured: true,
      voucherCheckoutEnabled: false,
    };
    const review = ['PAYG flight income', 'Pre-Paid flight income', 'GA instruction', 'Ground instruction'].map(
      (label, i) => ({
        label,
        key: i === 3 ? 'ground:test' : 'flight:' + i,
        source: 'Billing & Rates',
        required: i < 3,
        state: i === 3 ? 'Needs review' : 'Approved',
        issues: [],
        config: { accountId: 'sales', accountCode: '280', taxType: 'OUTPUT', itemCode: 'Flight training' },
      }),
    );
    await page.route('**/*', async (route) => {
      const req = route.request();
      const uri = new URL(req.url());
      if (uri.origin === origin) return route.continue();
      if (uri.origin !== 'https://settings.invalid') return route.abort();
      const body = req.postDataJSON();
      calls.push(body);
      const status = uri.pathname.endsWith('xero-connect') ? xero : stripe;
      if (body.action === 'status' && failStatus && status === xero)
        return route.fulfill({ status: 503, json: { error: 'Please try later.' } });
      if (body.action === 'save-settings' && status === xero) {
        xero.syncSettings.flight_invoice_due_days = body.settings.flightInvoiceDueDays;
        return route.fulfill({ json: xero });
      }
      if (body.action === 'status') return route.fulfill({ json: status });
      if (body.action === 'list-mapping-versions') return route.fulfill({ json: { review, versions: [] } });
      if (body.action === 'list-queue')
        return route.fulfill({
          json: {
            items: [],
            counts: { pending: 0, processing: 0, synced: 0, needs_review: 0, failed: 0, cancelled: 0 },
          },
        });
      errors.push('Unexpected action ' + body.action);
      return route.abort();
    });
    const url = origin + '/tests/fixtures/integrations-preview.html?tab=integrations';
    await page.goto(url, { timeout: 30000 });
    const waitForTab = async () => {
      await page.getByRole('heading', { name: 'Integrations', exact: true }).waitFor();
      await page.evaluate(() => document.fonts.ready);
    };
    await waitForTab();
    const xeroButton = page.getByRole('button', { name: /Xero Accounting/ });
    const stripeButton = page.getByRole('button', { name: /Stripe Payments/ });
    await page.getByText('Connected', { exact: true }).nth(1).waitFor();
    const assertFit = async () => {
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      assert(
        await page
          .locator('[data-active-settings-section]')
          .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      );
    };
    const capture = async (name) => {
      await assertFit();
      if (process.env.SCREEN_DIR)
        await page.screenshot({ path: process.env.SCREEN_DIR + '/' + name + '-' + width + '.png' });
    };
    await capture('after');
    assert((await stripeButton.boundingBox()).y < 400);
    assert(!calls.some((c) => c.action === 'list-queue'));
    await stripeButton.click();
    await page.getByLabel('Enable voucher checkout').waitFor();
    await capture('stripe');
    await xeroButton.click();
    await page.getByText('Flight invoices', { exact: true }).click();
    const terms = page.getByRole('spinbutton');
    assert.equal(await terms.inputValue(), '7');
    await capture('invoices');
    await terms.fill('14');
    await stripeButton.click();
    assert(await page.getByRole('button', { name: 'Refresh', exact: true }).isDisabled());
    await xeroButton.click();
    assert.equal(await terms.inputValue(), '14');
    await page.evaluate(() => window.__integrationsSettingsCancel());
    await page.waitForFunction(() => document.querySelector('input[type=number]').value === '7');
    await terms.fill('10');
    await page.evaluate(() => window.__integrationsSettingsSave());
    assert.equal(xero.syncSettings.flight_invoice_due_days, 10);
    await page.getByText('Accounts & GST', { exact: true }).click();
    await page.getByText('Refresh Xero accounts').waitFor();
    await assertFit();
    await page.goto(url + '&accountingReview=ground%3Atest#xero-accounting-review');
    await page.getByText('Ground instruction', { exact: true }).waitFor();
    await assertFit();
    assert.equal(await page.locator('#xero-accounting-review h5').first().innerText(), 'Ground instruction');
    await Promise.all([
      page.waitForResponse(
        (res) => res.url().endsWith('xero-sync') && res.request().postDataJSON().action === 'list-queue',
      ),
      page.goto(url + '#xero-sync-queue'),
    ]);
    await page.locator('details#xero-sync-queue[open]').waitFor();
    assert(calls.some((c) => c.action === 'list-queue'));
    await assertFit();
    await page.goto(url + '&dark');
    await page.getByText('Connected', { exact: true }).nth(1).waitFor();
    await capture('dark');
    await xeroButton.focus();
    await page.locator('summary').filter({ hasText: 'Flight invoices' }).press('Enter');
    await terms.waitFor();
    assert.equal(await terms.inputValue(), '10');
    await stripeButton.press('Space');
    await page.getByLabel('Enable voucher checkout').waitFor();
    await capture('dark-stripe');
    await page.goto(url + '&readonly&stripe_connect=success');
    await page.getByLabel('Enable voucher checkout').waitFor();
    assert(await page.getByLabel('Enable voucher checkout').isDisabled());
    await xeroButton.click();
    await page.getByText('Flight invoices', { exact: true }).click();
    assert(await terms.isDisabled());
    failStatus = true;
    const refresh = page.getByRole('button', { name: 'Refresh', exact: true });
    await refresh.click();
    await page.getByText('Xero status could not be confirmed.').waitFor();
    assert(await refresh.isEnabled());
    failStatus = false;
    await refresh.click();
    await page.getByText('Connected', { exact: true }).nth(1).waitFor();
    xero.connected = false;
    stripe.connected = false;
    await page.goto(url + '&offline');
    await page.getByText('Ready to connect', { exact: true }).nth(1).waitFor();
    await page.getByRole('button', { name: 'Connect Xero', exact: true }).waitFor();
    await capture('offline');
    await page.getByRole('button', { name: /Stripe Card payments/ }).click();
    await page.getByRole('button', { name: 'Verify and connect Stripe' }).waitFor();
    await assertFit();
    const beforeMember = calls.length;
    await page.goto(url + '&member');
    await page.locator('[data-active-settings-section]').waitFor();
    assert.equal(await page.getByRole('button').count(), 0);
    assert.equal(calls.length, beforeMember);
    console.log('Checked both integrations, saved form state, deep links and layout at', width);
    await page.close();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await server.close();
}
