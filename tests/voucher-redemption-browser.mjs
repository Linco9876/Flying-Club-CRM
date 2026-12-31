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
    name: 'anonymous-shopper', enforce: 'pre',
    load(id) {
      if (id.endsWith('/context/AuthContext.tsx')) return 'export const useAuth = () => ({user:null});';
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
    page.setDefaultTimeout(9000);
    const actions = [];
    const purchases = [];
    const calendarRequests = [];
    const products = ['Tecnam', 'Archer'].flatMap(make => [20, 40, 60].map((durationMinutes, i) => ({
      id: make + durationMinutes, name: make + ' trial flight', aircraftMode: make.toLowerCase(),
      durationMinutes, bookingBlockMinutes: [45,75,90][i], checkoutAvailable: true,
      bookingAvailable: true, aircraftOptions: [{ id: make, label: make, make, model: make }], price: 250,
    })));
    const photo = {id:'photo', name:'Photo package',price:15};
    const base = products.find(item=>item.id==='Tecnam40');
    const longer = products.find(item=>item.id==='Tecnam60');
    base.addons = [photo,{id:'base-only', name:'Short flight extra', price:10}];
    base.upgradeProductIds = [longer.id,'Tecnam20','Archer40','missing'];
    longer.price = 300;
    longer.addons = [photo];
    Object.assign(products.find(item=>item.id==='Archer40'), {checkoutAvailable:false, price:335});
    page.on('pageerror', error => errors.push(error.message));
    const pending = 'This voucher is waiting for payment confirmation. If the purchaser has already paid, please contact Bendigo Flying Club with the receipt. Don’t pay again.';
    let reply = { status: 409, json: { error: pending } };
    await page.route('**/*', route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.hostname === '127.0.0.1') return route.continue();
      if (url.hostname === 'checkout.invalid') return route.fulfill({body:'Offline checkout'});
      if (url.hostname !== 'voucher.invalid') return route.abort();
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (url.pathname === '/rest/v1/trial_voucher_shop_settings' && request.method() === 'GET') {
        return route.fulfill({ headers, json: { content: {}, revision: 1 } });
      }
      if (url.pathname === '/functions/v1/create-trial-voucher-checkout') {
        purchases.push(request.postDataJSON());
        return route.fulfill({ headers, json: { checkoutUrl: 'https://checkout.invalid/gift' } });
      }
      if (url.pathname !== '/functions/v1/trial-voucher-public') return route.abort();
      if (request.postDataJSON().action === 'checkout-status') {
        const paymentStatus = request.postDataJSON().sessionId;
        const checkout = paymentStatus === 'missing' ? null : {
          status: paymentStatus === 'paid' ? 'issued' : 'draft', paymentStatus,
          productName: 'Tecnam', warning: 'private provider error',
        };
        return route.fulfill({headers,json:{checkout}});
      }
      if (request.postDataJSON().action === 'products') return route.fulfill({headers, json: {products}});
      if (request.postDataJSON().action === 'book-now-availability') {
        const input = request.postDataJSON();
        calendarRequests.push(input);
        const timed = input.productId === 'Tecnam60' ? { ...slot, endTime:'2030-01-07T01:30:00Z',localTimeLabel:'11 am – 12:30 pm' } : slot;
        return route.fulfill({headers,json:{availabilityWindow,slots:input.date ? [timed] : []}});
      }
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
      code: 'BFC-TEST-TEST-PAID', status: 'issued', expiresAt: '2029-12-29T12:59:59Z', isTest: true, product: { name: 'Tecnam Demo', durationMinutes: 40, bookingBlockMinutes: 75 },
    } } };
    await input.fill('BFC-TEST-TEST-PAID');
    await press();
    await expect(details).toBeVisible();
    await expect(alert).toHaveCount(0);
    const pdf = mobile ? 'Mobile' : 'A4';
    const pendingDownload = page.waitForEvent('download');
    await page.getByRole('button', { name: pdf + ' PDF' }).click();
    const download = await pendingDownload;
    assert.equal(await download.failure(), null);
    assert.ok(download.suggestedFilename().endsWith(pdf.toLowerCase() + '.pdf') || download.suggestedFilename().endsWith(pdf + '.pdf'));
    if (process.env.VOUCHER_OUTPUT) await download.saveAs(process.env.VOUCHER_OUTPUT + '/' + pdf + '.pdf');
    await input.fill('');
    await expect(details).toHaveCount(0);
    await press();
    await expect(alert).toHaveText('Enter your voucher code.');
    assert.deepEqual(actions, Array(5).fill('verify'));
    await input.fill('BFC-TEST-TEST-PAID');
    await press();
    await page.getByLabel('Full name').fill('Fixture Recipient');
    await page.getByLabel('Email', {exact:true}).fill('recipient@example.test');
    await page.getByLabel('Phone').fill('0400000000');
    const availabilityWindow = { startDate:'2030-01-07',endDate:'2030-01-08' };
    const voucher = {...reply.json.voucher,status:'redeemed',guestDetailsRequired:false};
    reply = {status:200,json:{voucher,availabilityWindow}};
    await page.getByRole('button',{name:'Choose a flight time'}).click();
    await expect(page.getByRole('heading',{name:'Available times'})).toBeVisible();
    await expect(page.getByText(/sign in|setup link|check your inbox/i)).toHaveCount(0);
    assert.deepEqual(actions.slice(5),['verify','redeem']);
    const slot = {startTime:'2030-01-07T00:00:00Z', endTime:'2030-01-07T01:15:00Z', localDateKey:'2030-01-07',
      aircraftId:'fixture-plane', instructorId:'fixture-instructor', localTimeLabel:'11 am – 12:15 pm',rescheduleAllowed:true};
    reply = {status:200,json:{voucher,availabilityWindow,slots:[]}};
    await page.goto(server.resolvedUrls.local[0] + 'tests/fixtures/voucher-redemption.html?code=BFC-TEST-TEST-PAID');
    await expect(page.getByRole('heading',{name:'Available times'})).toBeVisible();
    assert.deepEqual(actions.slice(-2),['redeem','verify']);
    const day = page.locator('button[aria-pressed]:enabled').first();
    const choose = async locator => mobile ? locator.tap() : locator.click();
    reply.json.slots=[slot];
    await choose(day);
    const book=page.getByRole('button',{name:/11 am.*Book/});
    await expect(book).toBeVisible();
    reply.json={voucher:{...voucher,status:'booked'},booking:slot,confirmationEmailSent:true};
    await choose(book);
    await expect(page.getByRole('heading',{name:'Trial flight booked'})).toBeVisible();
    assert.equal(actions.at(-1),'book');
    await page.reload();
    await expect(page.getByRole('heading',{name:'Trial flight booked'})).toBeVisible();
    assert.equal(actions.at(-1),'verify');
    assert.ok(!actions.includes('resend-setup') && !actions.includes('my-voucher'));
    reply.json={...reply.json,availabilityWindow,slots:[]};
    await choose(page.getByRole('button',{name:'Reschedule booking'}));
    await expect(page.getByRole('heading',{name:'Choose a new time'})).toBeVisible();
    const later={...slot,startTime:'2030-01-07T03:00:00Z',endTime:'2030-01-07T04:15:00Z',localTimeLabel:'2 pm – 3:15 pm'};
    reply.json.slots=[later];
    await choose(day);
    const move=page.getByRole('button',{name:/2 pm.*Reschedule/});
    await expect(move).toBeVisible();
    reply.json={...reply.json,booking:later};
    await choose(move);
    await expect(page.getByRole('heading',{name:'Choose a new time'})).toHaveCount(0);
    await expect(page.getByText(/2 pm – 3:15 pm/).first()).toBeVisible();
    assert.equal(actions.at(-1),'reschedule');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
    await page.goto(server.resolvedUrls.local[0] + 'tests/fixtures/voucher-redemption.html?shop');
    await expect(page.getByText('Allow 75 minutes', {exact:false})).toBeVisible();
    for (const [duration, minutes] of [[20,45],[60,90],[40,75]]) {
      await page.getByRole('button',{name:new RegExp('^'+duration+' min')}).click();
      await expect(page.getByText('Allow '+minutes+' minutes', {exact:false})).toBeVisible();
    }
    await page.getByRole('button',{name:'Buy a gift voucher'}).click();
    await page.getByLabel('Full name').fill('Test Buyer');
    await page.getByLabel('Email address').fill('buyer@example.test');
    const offers = page.getByRole('group',{name:/Upgrade your flight/});
    const keep = offers.getByRole('radio',{name:/Keep 40 min/});
    const upgrade = offers.getByRole('radio',{name:/60 min/});
    await expect(offers.getByRole('radio')).toHaveCount(2);
    await expect(keep).toBeChecked();
    await expect(offers).toContainText('+$50.00');
    await choose(upgrade);
    await expect(page.getByText(/Allow 90 minutes/)).toBeVisible();
    await choose(keep);
    await expect(page.getByText(/Allow 75 minutes/)).toBeVisible();
    await page.getByLabel('Email the recipient').check();
    await page.getByLabel('Recipient email').fill('recipient@example.test');
    await page.getByRole('button',{name:'Continue to card payment'}).click();
    assert.equal(purchases.length,0);
    await page.getByRole('button',{name:'Continue to payment'}).click();
    await page.waitForURL('https://checkout.invalid/gift');
    assert.equal(purchases.length,1);
    assert.equal(purchases[0].productId,'Tecnam40');
    assert.equal(purchases[0].recipientEmail,'recipient@example.test');
    assert.equal(purchases[0].checkoutIntent,'gift_certificate');
    assert.equal(purchases[0].expectedTotalCents,25000);
    assert.equal(purchases[0].upgradeFromProductId,undefined);
    for (const timed of [false,true]) {
      await page.goto(server.resolvedUrls.local[0] + 'tests/fixtures/voucher-redemption.html?shop');
      await choose(page.getByRole('button',{name: timed ? 'Book a flight time instead' : 'Buy a gift voucher'}));
      await page.getByLabel('Full name').fill('Flight Buyer');
      await page.getByLabel('Email address').fill('buyer@example.test');
      if (timed) {
        await choose(page.locator('button[aria-pressed]:enabled').first());
        await choose(page.getByRole('button',{name:/11 am.*12:15 pm/}));
      }
      await page.getByLabel(/Photo package/).check();
      await page.getByLabel(/Short flight extra/).check();
      await choose(upgrade);
      await expect(page.getByLabel(/Photo package/)).toBeChecked();
      await expect(page.getByLabel(/Short flight extra/)).toHaveCount(0);
      await expect(page.getByText(/We removed Short flight extra/)).toBeVisible();
      await expect(page.getByLabel('Full name')).toHaveValue('Flight Buyer');
      await expect(page.getByText('$315.00',{exact:true})).toBeVisible();
      await expect(page.getByText(/Allow 90 minutes/)).toBeVisible();
      if (timed) {
        const longerSlot = page.getByRole('button',{name:/11 am.*12:30 pm/});
        await expect(longerSlot).toHaveAttribute('aria-pressed','false');
        assert.equal(calendarRequests.at(-1).productId,'Tecnam60');
        assert.equal(calendarRequests.at(-1).date,'2030-01-07');
        await choose(page.getByRole('button',{name:'Continue to payment'}));
        await expect(page.getByRole('alert')).toContainText('Choose an available trial flight time');
        await expect(offers).toContainText('Choose a new time');
        await choose(longerSlot);
        await expect(offers).not.toContainText('Choose a new time');
      }
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
      if (process.env.VOUCHER_OUTPUT && !timed) await page.locator('form').screenshot({path:process.env.VOUCHER_OUTPUT + '/checkout-' + width + '.png'});
      await choose(page.getByRole('button',{name: timed ? 'Continue to payment' : 'Continue to card payment'}));
      await page.waitForURL('https://checkout.invalid/gift');
      const order = purchases.at(-1);
      assert.equal(order.productId,'Tecnam60');
      assert.equal(order.upgradeFromProductId,'Tecnam40');
      assert.equal(order.expectedUpgradeCents,5000);
      assert.equal(order.expectedTotalCents,31500);
      assert.equal(order.checkoutIntent, timed ? 'book_now' : 'gift_certificate');
      assert.deepEqual(order.addonIds,['photo']);
    }
    for (const [session, expected] of [
      ['failed', 'Payment was unsuccessful'],
      ['refunded', 'This payment has been refunded'],
      ['pending', 'Please don’t pay again'],
      ['paid', 'Do not pay again'],
      ['missing', 'We couldn’t confirm this payment yet'],
    ]) {
      await page.goto(server.resolvedUrls.local[0] + 'tests/fixtures/voucher-redemption.html?shop&checkout=success&session_id=' + session);
      await expect(page.getByText(expected,{exact:false})).toBeVisible();
      await expect(page.getByText('private provider error',{exact:false})).toHaveCount(0);
    }
    assert.equal(purchases.length,3);
    assert.deepEqual(errors, []);
    console.log(width, 'pending, unknown, expired, server failure, issued, PDF, guest claim, code-only access, booking, reschedule, slot lengths and gift checkout passed');
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
