async page => {
  await page.unrouteAll();
  const module = body => ({ contentType: 'application/javascript', body });
  await page.route('**/src/context/AuthContext.tsx*', route => route.fulfill(module(`
    export const useAuth = () => ({ user: { id: 'test-user', roles: [location.search.includes('pilot') ? 'pilot' : 'admin'] } });
  `)));
  await page.route('**/src/context/financialProviderState.ts*', route => route.fulfill(module(`
    export const useFinancialProviders = () => ({
      capabilities: { billingActionsEnabled: false, xero: { accountingAvailable: !location.search.includes('disconnected') }},
      loading: false, error: null,
    });
  `)));
  await page.route('**/src/lib/xeroMemberBalance.ts*', route => route.fulfill(module(`
    export const fetchUserXeroBalance = async (userId, options = {}) => {
      if (userId !== 'test-user' || options.forceRefresh) throw new Error('Expected a saved balance for this pilot');
      const query = new URLSearchParams(location.search);
      if (query.has('failure')) throw new Error('Connection interrupted');
      const availableCredit = query.has('noCredit') ? undefined : 125.15;
      const outstandingInvoiceTotal = query.has('noDue') ? undefined : Number(query.get('due') ?? 25.15);
      return {
        userId, connected: true, linked: !query.has('unlinked'),
        availableCredit, outstandingInvoiceTotal, creditNoteCredit: 15,
        netBalance: availableCredit + 15 - outstandingInvoiceTotal,
        checkedAt: '2026-12-22T01:00:00Z',
      };
    };
  `)));
  const url = 'http://127.0.0.1:5187/tests/fixtures/profile-billing-preview.html';
  const card = page.getByRole('link', { name: /Open Balance & billing/i });
  const billing = page.getByRole('heading', { name: 'Balance & billing' });
  const expectAmount = async (query, amount) => {
    await page.goto(url + '?' + query);
    await card.getByText(amount, { exact: true }).waitFor();
    if (await card.getAttribute('href') !== '/billing') throw new Error('Incorrect billing destination');
    const content = await page.locator('main').innerText();
    if ((content.match(/\$/g) || []).length !== (amount.includes('$') ? 1 : 0)
        || /credit notes|outstanding invoices|last checked|refresh|view invoices/i.test(content)
        || await page.getByRole('button').count()) throw new Error('Unexpected profile detail or action');
  };

  await expectAmount('pilot', '$100.00');
  const edge = { position: { x: 10, y: 10 } };
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) await card.tap(edge);
  else await card.click(edge);
  await billing.waitFor();

  await expectAmount('due=150.25', '-$25.10');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await billing.waitFor();

  await expectAmount('due=125.15', '$0.00');
  for (const query of ['noCredit', 'noDue', 'failure', 'unlinked', 'disconnected']) {
    await expectAmount(query, 'Unavailable');
  }
  await page.goto(url + '?pilot&unlinked');
  await page.locator('main').waitFor();
  if (await page.getByRole('link').count()) throw new Error('Unlinked pilot saw a billing shortcut');
}
