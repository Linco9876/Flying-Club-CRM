// Run with deno test --allow-env --node-modules-dir=false tests/xero-sync-concurrent-requests.test.mjs
// Exercise the real handler up to the login check, without a server or network access.
import assert from 'node:assert/strict';

Deno.test('overlapping Xero requests keep their own browser response headers', async () => {
  const serve = Deno.serve;
  const env = { SUPABASE_URL: 'https://fixture.invalid', SUPABASE_ANON_KEY: 'fixture', SUPABASE_SERVICE_ROLE_KEY: 'fixture' };
  const original = Object.keys(env).map(key => [key, Deno.env.get(key)]);
  let handle;
  try {
    for (const [key, value] of Object.entries(env)) Deno.env.set(key, value);
    Deno.serve = handler => { handle = handler; };
    await import('../supabase/functions/xero-sync/index.ts');
    const origin = 'https://portal.bendigoflyingclub.com.au';
    const [browser, worker] = await Promise.all([
      handle(new Request(env.SUPABASE_URL, { method: 'POST', headers: { Origin: origin } })),
      handle(new Request(env.SUPABASE_URL, { method: 'POST' })),
    ]);
    assert.equal(browser.status, 401);
    assert.equal(worker.status, 401);
    assert.equal(browser.headers.get('Access-Control-Allow-Origin'), origin);
    assert.equal(worker.headers.get('Access-Control-Allow-Origin'), null);
  } finally {
    Deno.serve = serve;
    for (const [key, value] of original) {
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
    }
  }
});
