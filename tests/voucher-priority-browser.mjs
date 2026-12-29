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
      if (id.endsWith('/context/AuthContext.tsx')) return 'export const useAuth = () => ({user:{role:"admin"}});';
      if (id.endsWith('/context/financialProviderState.ts')) return 'export const useFinancialProviders = () => ({capabilities:{stripe:{connected:true,direct:true,mode:"live"}}});';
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
    const page = await browser.newPage({ viewport: { width, height: 860 }, isMobile: mobile, hasTouch: mobile });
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
    await page.route('**/*', route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.hostname === '127.0.0.1') return route.continue();
      if (url.hostname !== 'voucher.invalid') return route.abort();
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,PATCH,DELETE' };
      if (req.method() === 'OPTIONS') return route.fulfill({status:204, headers});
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
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('PASS voucher priority selection, reordering, saving, reload and cancel at ' + width + 'px');
  }
} finally {
  await browser?.close();
  await server.close();
}
