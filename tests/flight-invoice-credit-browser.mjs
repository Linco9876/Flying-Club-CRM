// Run with node tests/flight-invoice-credit-browser.mjs. No live accounting calls.
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

function invoice(id, mode, due = 12000) {
  return {
    id, payer: id, aircraft: 'VH-TST', startedAt: '2026-12-12T01:00:00Z', hours: 1, prepaidContactId: id,
    review: {
      status: 'invoiced', invoiceId: id, invoiceNumber: 'INV-' + id, invoiceStatus: due ? 'AUTHORISED' : 'PAID',
      approvedTotalCents: 12000, amountDueCents: due, prepaidAllocationCents: due || null,
      allowsPartialCredit: mode === 'payg', quote: { mode, contactId: id, rateId: mode },
    },
  };
}

const trial = invoice('Trial', 'payg', 26000);
trial.visitor = { usesSharedContact: false };
Object.assign(trial.review, { approvedTotalCents: 26000, canVoid: true, quote: {
  ...trial.review.quote, rateName: 'PAYG', alternatePayer: true, contactName: 'TIF',
  hireCents: 25000, fuelLevyCents: 1000, levyCents: 1000,
} });
const flights = [trial, invoice('Partial', 'payg'), invoice('Full', 'payg'), invoice('Notes', 'payg'),
  invoice('Empty', 'payg'), invoice('Paid', 'payg', 0), invoice('Prepaid', 'prepaid'), invoice('Unknown', 'payg'), invoice('Rejected', 'payg'),
  { ...invoice('New', 'payg'), review: null, suggestedRate: { id: 'payg', name: 'PAYG' } }];
const server = await createServer({
  configFile: false, envDir: false, server: { host: '127.0.0.1', hmr: false },
  define: {
    'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://invoices.invalid'),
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
    const calls = [];
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const request = route.request();
      if (new URL(request.url()).origin === origin) return route.continue();
      if (request.url() !== 'https://invoices.invalid/functions/v1/xero-sync') return route.abort();
      const body = request.postDataJSON();
      calls.push(body);
      const { action, flightId } = body;
      if (flightId === 'Trial') {
        const correction = { originalTotalCents: 26000, correctedTotalCents: 25000, differenceCents: -1000,
          originalLevyCents: 1000, levyCents: 0, hireCents: 25000, rateName: '60 min Gift voucher',
          accountCode: '280.1', itemCode: 'AIRCRAFT TRAINING TIF 60', reason: 'Agreed trial price' };
        if (action === 'preview-manual-flight-invoice') return route.fulfill({ json: { options: [
          { id: 'payg', label: 'PAYG', chargeType: 'tach' },
          { id: '60', label: '60 min Gift voucher', chargeType: 'flat', trialEdit: true, soloRate: 300, dualRate: 300 },
        ], hourlyHireHours: { dual: 1, solo: 0 } } });
        if (action === 'preview-flight-invoice-edit') return route.fulfill({ json: { ...correction, fingerprint: 'trial' } });
        if (action === 'submit-flight-invoice-edit') return route.fulfill({ json: { review: { ...trial.review,
          status: 'correction_required', canVoid: false, chargeCorrection: correction,
          invoiceEdit: { phase: 'awaiting_approval', creditCents: 0, releasedCents: 0 } } } });
      }
      if (action === 'list-manual-flight-invoices' && flightId) {
        const sent = calls.find(c => c.flightId === flightId && c.action === 'apply-manual-flight-credit');
        const reads = calls.filter(c => c.flightId === flightId && c.creditRequestId && c.action === action);
        const completed = sent && body.creditRequestId && (flightId !== 'Full' || reads.length > 1);
        const updated = invoice(flightId, flightId === 'Prepaid' ? 'prepaid' : 'payg', completed ? 12000 - sent.amountCents : 12000);
        return route.fulfill({ json: { flights: [updated], total: 1, pageSize: 50,
          creditReceipt: completed ? {
            requestId: flightId === 'Unknown' ? 'different-payment' : sent.creditRequestId,
            invoiceId: flightId, appliedCents: sent.amountCents,
            prepaidBalance: { contactId: flightId, availableCents: 20000 - sent.amountCents, creditNoteCents: 0 },
          } : null,
        } });
      }
      if (action === 'refresh-manual-flight-invoice') return route.fulfill({ json: {
        review: invoice(flightId, 'payg', 7000).review,
      } });
      if (action === 'list-manual-flight-invoices') return route.fulfill({ json: { flights, total: flights.length, pageSize: 50 } });
      if (action === 'preview-manual-flight-invoice') return route.fulfill({ json: {
        options: [{ id: 'payg', label: 'PAYG' }],
        ...(body.rateId && { fingerprint: 'test', flightDate: '2026-12-12', quote: {
          mode: 'payg', rateName: 'PAYG', contactId: flightId, contactName: flightId,
          hireCents: 12000, totalCents: 12000, lines: { levies: [] },
        } }),
      } });
      if (action === 'approve-manual-flight-invoice') return route.fulfill({ json: {
        review: invoice(flightId, 'payg').review,
      } });
      if (action === 'get-manual-flight-prepaid-balance') return route.fulfill({ json: {
        contactId: flightId, availableCents: ({ Partial: 7300, Empty: 0, Notes: 2000 })[flightId] ?? 20000,
        creditNoteCents: flightId === 'Notes' ? 2000 : 0,
      } });
      if (action === 'apply-manual-flight-credit' && ['Prepaid', 'Full', 'Unknown'].includes(flightId)) return route.abort('failed');
      if (action === 'apply-manual-flight-credit' && flightId === 'Rejected') return route.fulfill({
        status: 409, json: { error: 'Available Xero credit changed.' },
      });
      if (action === 'apply-manual-flight-credit') return route.fulfill({ json: {
        review: invoice(flightId, 'payg', 4700).review,
        prepaidBalance: { contactId: flightId, availableCents: 0 },
      } });
      errors.push(action);
      return route.abort();
    });
    await page.goto(origin + '/tests/fixtures/flight-invoice-preview.html');
    const button = name => page.getByRole('button', { name, exact: true });
    const select = id => button('Review ' + id + ' flight on VH-TST')[width < 600 ? 'tap' : 'click']();
    await button('Review Partial flight on VH-TST').waitFor();
    assert.deepEqual(calls.map(call => call.action), ['list-manual-flight-invoices']);
    page.setDefaultTimeout(5000);
    await select('Partial');
    assert.equal(await button('Review account credit').count(), 0);
    await button('Apply $73.00 prepaid credit').waitFor();
    await page.getByText('Remaining invoice balance $47.00').waitFor();
    assert.ok(!calls.some(call => call.action.startsWith('apply-')));
    await button('Apply $73.00 prepaid credit').click();
    await page.getByText('Applied account credit in Xero.').waitFor();
    await page.locator('#flight-invoice-balance-Partial').getByText('$47.00').waitFor();
    await select('Full');
    await button('Apply $120.00 prepaid credit').waitFor();
    await page.getByLabel('Credit to apply').fill('50');
    await button('Apply $50.00 prepaid credit').waitFor();
    await select('Notes');
    await button('Apply $20.00 account credit').waitFor();
    await select('Empty');
    await page.getByText('There is no eligible account credit available.').waitFor();
    await select('Paid');
    await page.getByText('Xero INV-Paid').waitFor();
    assert.equal(await page.getByRole('region', { name: 'Review account credit' }).count(), 0);
    await select('Prepaid');
    await button('Apply $120.00 prepaid credit').waitFor();
    await select('New');
    await button('Preview charge').click();
    await page.getByLabel(/I checked the rate/).check();
    assert.ok(!calls.some(c => c.flightId === 'New' && c.action === 'get-manual-flight-prepaid-balance'));
    await button('Approve and create Xero invoice').click();
    await button('Apply $120.00 prepaid credit').waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(calls.filter(c => c.action === 'get-manual-flight-prepaid-balance').map(c => c.flightId),
      ['Partial', 'Full', 'Notes', 'Empty', 'Prepaid', 'New']);
    const { creditRequestId } = calls.find(c => c.action === 'apply-manual-flight-credit');
    assert.match(creditRequestId, /^[a-f0-9-]{36}$/);
    assert.deepEqual(calls.filter(c => c.action.startsWith('apply-')), [{
      action: 'apply-manual-flight-credit', flightId: 'Partial', confirm: true, expectedDueCents: 12000,
      amountCents: 7300, creditNoteCents: 0, prepaidCents: 7300, creditRequestId,
    }]);
    const checkCalls = (id, count) => {
      const writes = calls.filter(c => c.flightId === id && c.action === 'apply-manual-flight-credit');
      const reads = calls.filter(c => c.flightId === id && c.action === 'list-manual-flight-invoices' && c.creditRequestId);
      assert.equal(writes.length, 1);
      assert.notEqual(writes[0].creditRequestId, creditRequestId);
      assert.equal(reads.length, count);
      for (const read of reads) assert.equal(read.creditRequestId, writes[0].creditRequestId);
    };
    await select('Prepaid');
    await button('Apply $120.00 prepaid credit').click();
    await page.getByText('Xero confirmed $120.00 in credit. $0.00 remaining.').waitFor();
    await page.locator('#flight-invoice-balance-Prepaid').getByText('$0.00').waitFor();
    checkCalls('Prepaid', 1);

    await select('Full');
    await page.getByLabel('Credit to apply').fill('50');
    await button('Apply $50.00 prepaid credit').click();
    await page.getByText('Xero confirmed $50.00 in credit. $70.00 remaining.').waitFor();
    await button('Apply $70.00 prepaid credit').waitFor();
    checkCalls('Full', 2);

    if (width === 1280) {
      await select('Unknown');
      await page.getByLabel('Credit to apply').fill('50');
      await button('Apply $50.00 prepaid credit').click();
      await page.getByText(/Credit payment unconfirmed/).waitFor({ timeout: 9000 });
      assert.equal(await page.getByRole('region', { name: 'Review account credit' }).count(), 0);
      assert.equal(await button('Email invoice').count(), 0);
      await button('Refresh from Xero').click();
      await button('Apply $70.00 prepaid credit').waitFor();
      checkCalls('Unknown', 3);
      await select('Rejected');
      await button('Apply $120.00 prepaid credit').click();
      await page.getByText('Available Xero credit changed.').waitFor();
      checkCalls('Rejected', 0);
    }
    await select('Paid');
    assert.equal(await button('Void invoice').count(), 0);
    await select('Trial');
    await button('Edit invoice').click();
    await page.getByLabel('Reason for correction').fill('Check the levy');
    await button('Void invoice').click();
    await page.getByText('Void INV-Trial in Xero?').waitFor();
    assert.equal(await button('Confirm void invoice').isDisabled(), true);
    await page.getByRole('region', { name: 'Confirm void invoice' }).getByRole('button', { name:'Cancel' }).click();
    assert.equal(await page.getByLabel('Reason for correction').inputValue(), 'Check the levy');
    assert.equal(await page.getByLabel(/Corrected hire total incl/).inputValue(), '250.00');
    await page.getByLabel(/Remove fuel levy/).check();
    await page.getByText(/This keeps PAYG accounting/).waitFor();
    await page.getByLabel('Flight rate').selectOption('60');
    assert.equal(await page.getByLabel(/Remove fuel levy/).count(), 0);
    await page.getByText("Standard hire $300.00", { exact: false }).waitFor();
    await page.getByLabel('Reason for correction').fill('Agreed trial price');
    await button('Preview correction').click();
    await page.getByText('Levies $10.00 → $0.00').waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    const edit = calls.find(call => call.action === 'preview-flight-invoice-edit');
    assert.deepEqual([edit.flightId, edit.trialFlight, edit.rateId, edit.reviewedHireCents], ['Trial', true, '60', 25000]);
    if (process.env.FLIGHT_EDIT_OUTPUT) await page.getByRole('region',{name:'Correct flight charge'}).screenshot({
      path: process.env.FLIGHT_EDIT_OUTPUT + '/edit-' + width + '.png' });
    await button('Submit for approval').click();
    await button('Approve edited invoice').waitFor();
    await page.getByText(/Xero account 280.1/).waitFor();
    assert.ok(!calls.some(call => ['void-manual-flight-invoice', 'approve-flight-invoice-edit'].includes(call.action)));
    assert.deepEqual(errors, []);
    await page.close();
    console.log('Flight credit passed at ' + width + 'px');
  }
} finally {
  await browser?.close();
  await server.close();
}
