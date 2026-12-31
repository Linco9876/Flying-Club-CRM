// Exercise the product editor and real Supabase update payload against a local fixture.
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
    name: 'voucher-editor-fixtures', enforce: 'pre',
    load(id) {
      if (id.endsWith('/context/AuthContext.tsx')) return 'export const useAuth = () => ({user:{role:location.search.includes("staff")?"instructor":"admin"}});';
      if (id.endsWith('/context/financialProviderState.ts')) return 'export const useFinancialProviders = () => ({capabilities:{stripe:{connected:true,direct:innerWidth>600,mode:innerWidth>600?"live":"test"}}});';
      if (id.endsWith('/hooks/useAircraft.ts')) return 'export const useAircraft = () => ({aircraft:[{id:"plane",registration:"24-0001",make:"Tecnam",model:"P92",status:"serviceable"}]});';
      if (id.endsWith('/hooks/useUsers.ts')) return `
        export const useUsers = () => ({getInstructors:()=>[
          {id:"a",name:"Alex Morgan"}, {id:"b",name:"Blake Montgomery"}, {id:"c",name:"Casey Taylor"},
        ]});`;
    },
  }],
});

let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  for (const width of [1280, 375]) {
    const mobile = width < 600;
    const page = await browser.newPage({ viewport: { width, height: 860 }, locale: 'en-AU', timezoneId: 'UTC', isMobile: mobile, hasTouch: mobile });
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const product = {
      id: 'product', name: 'Tecnam trial flight', duration_minutes: 40, price: 250, aircraft_mode: 'specific',
      aircraft_ids: ['plane'], instructor_ids: ['deleted-profile','c','a'], email_subject: 'Fly', booking_instructions: 'Choose a time', email_body: 'Your flight', is_active: true,
    };
    const longer = { ...product, id:'hour', duration_minutes:60, price:300 };
    const hidden = { ...longer, id:'inactive', is_active:false };
    const updates = [];
    const pending = {
      id:'gift', code:'GIFT-ONE', purchaser_email:'buyer@example.test', checkout_intent:'gift_certificate',
      payment_status:'pending', status:'draft', stripe_checkout_session_id:'original-link', payment_source:'stripe',
      send_to_recipient:true, recipient_email:'guest@gmail.com.ai', recipient_name:'Sam',
      recipient_delivery_at:'2021-01-01T00:00:00Z', delivery_revision:0,
      trial_flight_voucher_products: { name: product.name }, created_at:new Date().toISOString(),
    };
    const paid = {...pending,id:'paid',code:'GIFT-TWO',payment_status:'paid',status:'issued',
      recipient_delivery_at:'2034-06-14T02:30:00Z'};
    const gifts = [pending, paid, {...paid,id:'sent',code:'GIFT-SENT', delivered_at:new Date().toISOString()}];
    const deliveryEdits = [];
    let paymentDuringSave = false;
    await page.route('**/*', route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.hostname === '127.0.0.1') return route.continue();
      if (url.hostname !== 'voucher.invalid') return route.abort();
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,PATCH,DELETE' };
      if (req.method() === 'OPTIONS') return route.fulfill({status:204, headers});
      if (url.pathname === '/rest/v1/trial_flight_vouchers') {
        if (req.method() !== 'PATCH') return route.fulfill({headers, json:gifts});
        const row = gifts.find(g => url.searchParams.get('id') === 'eq.' + g.id);
        const update = req.postDataJSON();
        assert.deepEqual(Object.keys(update).sort(),['recipient_delivery_at','recipient_email','recipient_name']);
        for (const key of ['delivery_revision','status','payment_status']) assert.equal(url.searchParams.get(key),'eq.' + row[key]);
        for (const key of ['delivered_at','email_delivery_claimed_at']) assert.equal(url.searchParams.get(key),'is.null');
        if (paymentDuringSave) {
          Object.assign(row,{payment_status:'paid',status:'issued',delivered_at:new Date().toISOString()});
          return route.fulfill({headers,json:[]});
        }
        deliveryEdits.push(update);
        Object.assign(row,update,{delivery_revision:row.delivery_revision+1});
        return route.fulfill({headers,json:row});
      }
      if (url.pathname === '/rest/v1/trial_flight_voucher_products') {
        if (req.method() === 'PATCH') {
          const change = req.postDataJSON();
          updates.push(change);
          Object.assign(product, change);
          return route.fulfill({headers, json:{ id: product.id }});
        }
        return route.fulfill({headers, json:[product,longer,hidden]});
      }
      return route.fulfill({headers, json:[]});
    });
    const press = locator => mobile ? locator.tap() : locator.click();
    const button = name => page.getByRole('button',{name,exact:true});
    const rows = page.getByRole('list',{name:'Instructor priority'}).getByRole('listitem');
    const order = (...names) => expect(rows).toContainText(names);
    await page.goto(server.resolvedUrls.local[0] + 'tests/fixtures/voucher-priority.html');
    await press(button('Edit').first());
    await expect(page.getByText('Portal price in AUD', {exact:true})).toBeVisible();
    await expect(button('Create checkout price')).toHaveCount(0);
    await order('Casey Taylor','Alex Morgan','Blake Montgomery');
    await expect(rows).toHaveCount(3);
    await expect(rows.first()).toContainText('Priority 1');
    await expect(button('Move Casey Taylor up')).toBeDisabled();
    await press(button('Move Alex Morgan up'));
    await press(page.getByRole('checkbox',{name:'Blake Montgomery'}));
    await order('Alex Morgan','Casey Taylor','Blake Montgomery');
    await expect(button('Move Blake Montgomery down')).toBeDisabled();
    if (mobile) await press(button('Move Casey Taylor down'));
    else await button('Move Casey Taylor down').press('Enter');
    await order('Alex Morgan','Blake Montgomery','Casey Taylor');
    const section = page.getByRole('region',{name:'Eligible instructors'});
    assert.ok(await section.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth + 1));
    if (process.env.VOUCHER_OUTPUT) await section.screenshot({path:process.env.VOUCHER_OUTPUT + '/priority-' + width + '.png'});
    const offers = page.getByRole('group',{name:'Flight upgrades'});
    await expect(offers.getByRole('checkbox')).toHaveCount(1);
    await expect(offers).toContainText('+$50.00');
    await press(offers.getByRole('checkbox'));
    await expect(offers.getByRole('checkbox')).toBeChecked();
    if (process.env.VOUCHER_OUTPUT) await offers.screenshot({path:process.env.VOUCHER_OUTPUT + '/offers-' + width + '.png'});
    await press(button('Save product'));
    await expect(section).toHaveCount(0);
    assert.equal(updates.length,1);
    assert.deepEqual(updates[0].instructor_ids,['a','b','c','deleted-profile']);
    assert.deepEqual(updates[0].aircraft_ids,['plane']);
    assert.deepEqual(updates[0].upgrade_product_ids,['hour']);
    await page.reload();
    await press(button('Edit').first());
    await order('Alex Morgan','Blake Montgomery','Casey Taylor');
    await expect(offers.getByRole('checkbox')).toBeChecked();
    await press(offers.getByRole('checkbox'));
    await press(page.getByRole('checkbox',{name:'Alex Morgan'}));
    await order('Blake Montgomery','Casey Taylor','Alex Morgan');
    await press(button('Cancel').first());
    await press(button('Edit').first());
    await order('Alex Morgan','Blake Montgomery','Casey Taylor');
    assert.equal(updates.length,1);
    await expect(offers.getByRole('checkbox')).toBeChecked();
    const recent = page.getByRole('button',{name:/Recent vouchers/i});
    await press(recent);
    const show = async code => {
      const card = page.getByText(code,{exact:true}).first().locator('xpath=ancestor::div[.//button[normalize-space()="More"]][1]');
      await press(card.getByRole('button',{name:'More'}));
    };
    await show('GIFT-SENT');
    await expect(button('Edit delivery')).toHaveCount(0);
    await show('GIFT-ONE');
    await press(button('Edit delivery'));
    const editor = page.getByRole('dialog',{name:'Edit voucher delivery'});
    const send = editor.getByLabel('Send voucher');
    const time = editor.getByLabel('Delivery date and time (Bendigo)');
    await expect(send).toHaveValue('first');
    await press(button('Did you mean guest@gmail.com?'));
    await expect(editor.getByLabel('Recipient email')).toHaveValue('guest@gmail.com');
    await editor.getByLabel('Recipient name').fill('Sam Morgan');
    await send.selectOption('later');
    await time.fill('2021-01-01T09:00');
    await press(button('Save changes'));
    await expect(editor.getByRole('alert')).toContainText('future');
    await time.fill('2034-01-14T13:30');
    assert.ok(await editor.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth));
    if (process.env.VOUCHER_OUTPUT) await editor.screenshot({path:process.env.VOUCHER_OUTPUT + '/delivery-' + width + '.png'});
    await press(button('Save changes'));
    await expect(editor).toHaveCount(0);
    assert.deepEqual(deliveryEdits,[{recipient_name:'Sam Morgan',recipient_email:'guest@gmail.com',recipient_delivery_at:'2034-01-14T02:30:00.000Z'}]);
    await press(button('Edit delivery'));
    await expect(time).toHaveValue('2034-01-14T13:30');
    await press(editor.getByRole('button',{name:'Cancel'}));
    await show('GIFT-TWO');
    await press(button('Edit delivery').first());
    await expect(time).toHaveValue('2034-06-14T12:30');
    await send.selectOption('first');
    await press(button('Save and queue email'));
    await expect(editor).toHaveCount(0);
    assert.equal(deliveryEdits.length,2);
    assert.equal(deliveryEdits[1].recipient_delivery_at,null);
    paymentDuringSave = true;
    await press(button('Edit delivery').last());
    await editor.getByLabel('Recipient name').fill('Stale');
    await press(button('Save changes'));
    await expect(editor).toHaveCount(0);
    await expect(button('Edit delivery')).toHaveCount(1);
    assert.equal(pending.recipient_name,'Sam Morgan');
    assert.equal(deliveryEdits.length,2);
    await page.goto(page.url() + '?staff');
    await press(recent);
    await show('GIFT-TWO');
    await expect(button('Edit delivery')).toHaveCount(0);
    console.log('PASS delivery corrections, timing, cancellation, payment conflict, paid queue and permissions at ' + width + 'px');
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('PASS voucher priority selection, reordering, saving, reload and cancel at ' + width + 'px');
  }
} finally {
  await browser?.close();
  await server.close();
}
