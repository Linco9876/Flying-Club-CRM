async page => {
  await page.unrouteAll();
  await page.route('**/src/lib/supabase.ts*', route => route.fulfill({ contentType: 'application/javascript', body: `
    window.calls = [];
    export const publicSupabaseUrl = 'https://example.invalid';
    export const publicSupabaseKey = 'test';
    export const supabase = {
      auth: { getSession: async () => ({ data: { session: { user: { id: 'member-1' } } } }), onAuthStateChange: () => {} },
      functions: { invoke: async (name, { body }) => {
        window.calls.push(body.action);
        return { data: { connected: true, linked: true, userId: body.userId, checkedAt: '2026-12-22T01:00:00Z',
          availableCredit: 100, netBalance: 70, outstandingInvoiceTotal: 30, invoices: [] } };
      } },
    };
  ` }));
  await page.route('**/balance-test.html', route => route.fulfill({ contentType: 'text/html', body: '<html></html>' }));
  await page.goto('http://127.0.0.1:5187/balance-test.html');
  await page.evaluate(async () => {
    const reads = await import('/src/lib/xeroMemberBalance.ts');
    const cache = await import('/src/lib/xeroReadCache.ts');
    await Promise.all([reads.fetchOwnXeroBalance(), reads.fetchUserXeroBalance('member-1')]);
    await reads.fetchUserXeroBalance('member-1');
    if (window.calls.join() !== 'saved-balance') throw new Error('Browsing requested live documents or bypassed cache');
    await reads.fetchUserXeroBalance('member-1', { forceRefresh: true });
    await reads.fetchOwnXeroBalance();
    await reads.fetchOwnXeroInvoices();
    if (window.calls.join() !== 'saved-balance,refresh-balance,saved-balance,invoices') throw new Error('Unexpected refresh sequence');
    const referenceStart = window.calls.length;
    await Promise.all([cache.readXeroReference('list-accounts'), cache.readXeroReference('list-accounts')]);
    if (window.calls.length - referenceStart !== 1) throw new Error('Settings account lists did not share requests');
  });
}
