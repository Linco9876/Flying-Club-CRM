async page => {
  await page.unrouteAll();
  const module = body => ({ contentType: 'application/javascript', body });
  await page.route('**/src/context/AuthContext.tsx*', route => route.fulfill(module(`
    export const useAuth = () => ({ user: { id: 'test-user', roles: ['admin'] } });
  `)));
  await page.route('**/src/context/financialProviderState.ts*', route => route.fulfill(module(`
    export const useFinancialProviders = () => ({
      capabilities: { billingActionsEnabled: false, xero: { accountingAvailable: !location.search.includes('disconnected') }},
      loading: false, error: null, refresh: async () => {},
    });
  `)));
  await page.route('**/src/lib/xeroMemberBalance.ts*', route => route.fulfill(module(`
    let calls = 0;
    export const fetchUserXeroBalance = async (userId, options) => {
      calls++;
      if ((location.search.includes('failure') && calls === 1) || calls === 3) throw new Error('Connection interrupted');
      return {
        userId, connected: true, linked: !location.search.includes('unlinked'),
        availableCredit: options.forceRefresh ? 165 : 125, creditNoteCredit: 15, outstandingInvoiceTotal: 25,
        checkedAt: options.forceRefresh ? '2026-12-23T01:00:00Z' : '2026-12-22T01:00:00Z',
      };
    };
  `)));
  const url = 'http://127.0.0.1:5187/tests/fixtures/profile-billing-preview.html';
  await page.goto(url);
  await page.getByText('$125.00', { exact: true }).waitFor();
  await page.getByText('$15.00', { exact: true }).waitFor();
  await page.getByText('$25.00', { exact: true }).waitFor();
  await page.getByText(/Last checked 22 Dec/).waitFor();
  const refresh = page.getByRole('button', { name: 'Refresh balance' });
  await refresh.click();
  await page.getByText('$165.00', { exact: true }).waitFor();
  await refresh.click();
  await page.getByText('Could not refresh. Showing saved balance.').waitFor();
  await page.getByText('$165.00', { exact: true }).waitFor();
  await page.getByText(/Last checked 23 Dec/).waitFor();
  if (await page.getByRole('button', { name: /Pay|Charge/ }).count()) throw new Error('Payment exposed');
  await page.goto(url + '?unlinked');
  await page.getByText('Your account isn’t linked to Xero yet.', { exact: true }).waitFor();
  await page.goto(url + '?disconnected');
  await page.getByText('Xero is currently disconnected.', { exact: true }).waitFor();
  await page.goto(url + '?failure');
  await page.getByText('Unable to load billing', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Retry billing', exact: true }).click();
  await page.getByText('$165.00', { exact: true }).waitFor();
}
