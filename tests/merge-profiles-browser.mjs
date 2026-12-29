// Local, disposable UI test. The only allowed backend is the fixture below.
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  envDir: false,
  server: { host: '127.0.0.1', hmr: false },
  define: {
    'import.meta.env.VITE_SUPABASE_URL': JSON.stringify('https://merge.invalid'),
    'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify('fixture'),
  },
});
const rows = ['Pat Smith', 'Patricia Smith'].map((name, i) => ({
  name,
  id: 'profile-' + i,
  active: true,
  email: 'pat.smith' + i + '@example.invalid',
  phone: '040000000' + i,
  created_at: '2025-01-01',
  role: 'pilot',
}));
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  for (const width of [1120, 375, 320]) {
    const mobile = width < 600;
    const kind = width === 375 ? 'visitor' : 'user';
    const page = await browser.newPage({
      viewport: { width, height: mobile ? 680 : 850 },
      isMobile: mobile,
      hasTouch: mobile,
    });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const calls = [];
    let blocked = true;
    await page.route('https://merge.invalid/**', async (route) => {
      if (route.request().method() === 'OPTIONS')
        return route.fulfill({
          status: 204,
          headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
        });
      const { p_request: body } = route.request().postDataJSON();
      calls.push(body);
      const options = Object.fromEntries(
        ['name', 'phone', ...(kind === 'user' ? [] : ['email'])].map((key) => [
          key,
          { keep: rows[0][key], other: rows[1][key], selected: body.choices?.[key] || 'keep' },
        ]),
      );
      const details = Object.fromEntries(Object.entries(options).map(([k, v]) => [k, v[v.selected]]));
      const data =
        body.action === 'search'
          ? rows
          : body.action === 'confirm'
            ? { name: details.name }
            : {
                options,
                details,
                login: kind === 'user' ? rows[0].email : null,
                counts: { Bookings: 12, Flights: 6, Documents: 2 },
                blockers: blocked ? ['Different Xero contacts. Resolve both links.'] : [],
                previewId: blocked ? null : 'valid-token',
                portalBalances: kind === 'user' ? [100, 30, 130] : null,
                xero: {
                  keep: 'Pat Smith',
                  keepId: 'xero-1001',
                  snapshot: { checkedAt: '2026-10-10', creditCents: 5000, dueCents: 2700 },
                },
              };
      await route.fulfill({ json: data, headers: { 'access-control-allow-origin': '*' } });
    });
    await page.goto(server.resolvedUrls.local[0] + 'tests/fixtures/merge-profiles.html');
    const btn = (name) => page.getByRole('button', { name, exact: true });
    const press = async (locator) => (mobile ? locator.tap() : locator.click());
    if (kind === 'visitor') await press(btn('Visitors'));
    for (const row of rows) {
      await page.getByRole('searchbox').fill('pat');
      await press(page.getByRole('button', { name: new RegExp(row.email) }));
    }
    await press(btn('Swap profiles'));
    await press(btn('Swap profiles'));
    await press(btn('Choose details'));
    await page.getByText('Merge paused').waitFor();
    assert.equal(await btn('Preview merge').count(), 0);
    blocked = false;
    await press(btn('Back'));
    await press(btn('Choose details'));
    await press(page.getByRole('radio', { name: 'Patricia Smith' }));
    await press(btn('Preview merge'));
    await page.getByText('After merging').waitFor();
    assert.ok(await btn('Merge profiles').isDisabled());
    assert.equal(calls.filter((c) => c.action === 'confirm').length, 0);
    assert.ok(await page.getByText('$50.00', { exact: true }).isVisible());
    assert.ok(
      await page
        .locator('dialog')
        .evaluate((el) =>
          [el, ...el.querySelectorAll('div,dl,section')].every((d) => d.scrollWidth <= d.clientWidth + 1),
        ),
    );
    if (process.env.MERGE_SHOTS) await page.screenshot({ path: '/tmp/merge-' + width + '.png' });
    await press(page.getByRole('checkbox'));
    await press(btn('Merge profiles'));
    await page.getByText('Profiles merged').waitFor();
    assert.equal(await page.evaluate(() => window.merged), true);
    assert.deepEqual(
      calls.filter((c) => c.action === 'confirm'),
      [
        {
          kind,
          action: 'confirm',
          keepId: rows[0].id,
          otherId: rows[1].id,
          choices: { name: 'other' },
          confirmed: true,
          previewId: 'valid-token',
        },
      ],
    );
    assert.deepEqual(errors, []);
    await page.close();
    console.log('Merge profiles passed at ' + width + 'px');
  }
} finally {
  await browser?.close();
  await server.close();
}
