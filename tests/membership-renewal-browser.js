export default async (page, origin) => {
  const go = async (query) => {
    await page.goto(origin + '/tests/fixtures/renewal-preview.html?' + query);
    await page.locator('h2, main > div > p:not([role])').first().waitFor();
    if (
      await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2)
    ) throw Error('Horizontal overflow');
  };
  const see = async (text) => page.getByText(text).first().waitFor();
  const button = (name) => page.getByRole('button', { name }).first();
  const click = async (name) => button(name).click();
  const cancel = async () => {
    await click('Cancel membership');
    await click('Check my credit');
  };
  await go('credit=16000');
  await see('Your prepaid funds cover the full amount.');
  await click('Renew using $150.00 credit');
  await see('Thank you for supporting the club.');
  await see('Print or save as PDF');
  await go('credit=7000');
  await page.getByLabel('Bank transfer').check();
  await click('+$10');
  await see('$90.00');
  await click('Create invoice for bank transfer');
  await see('BFC-EXAMPLE');
  await click('Check payment status');
  await see('Invoice DEMO');
  await go('credit=0');
  await page.getByLabel('Card or digital wallet').check();
  await page.getByLabel('Renew automatically each year').check();
  await page.getByLabel('Use prepaid funds first').check();
  await click('Other');
  await page.getByLabel('Gift amount').fill('0.10');
  if (!await button('Continue to pay').isDisabled()) throw Error('Small gift accepted');
  await page.getByLabel('Gift amount').fill('12.50');
  await page.getByLabel('Include this').check();
  await click('Continue to pay $162.50');
  await see('Payment processing');
  await click('Check payment status');
  await see('Invoice DEMO');
  await go('case=failed');
  await page.getByLabel('Bank direct debit').check();
  await click('Continue to pay $80.00');
  await see('Payment processing');
  await click('Check payment status');
  await see('Invoice DEMO');
  await go('case=stale');
  await click('Refresh credit');
  await click('Renew using $150.00');
  await see('Your credit changed.');
  await go('credit=0');
  await click('Stop automatic renewal');
  await see('Automatic renewal is off.');
  await cancel();
  await see('You have no available prepaid credit');
  await click('Confirm cancellation');
  await see('Thank you for being part');
  await go('case=unknown');
  await cancel();
  await see('We need to review your credit');
  await click('Confirm cancellation');
  await see('No funds have been donated');
  await go('credit=3000');
  await cancel();
  await page.getByLabel('Donate my balance').check();
  if (!await button('Confirm cancellation').isDisabled()) throw Error('Missing gift consent');
  await page.getByLabel('I confirm my gift').check();
  await click('Confirm cancellation');
  await see('Thank you for choosing to give $30.00');
  for (const split of [true, false]) {
    await go('credit=7000');
    await cancel();
    await page.getByLabel('Resign today').check();
    await page.getByLabel(split ? 'Donate part' : 'Request a refund').check();
    if (split) {
      await page.getByLabel('Donation amount').fill('20');
      await page.getByLabel('I confirm my gift').check();
    }
    await page.getByLabel('Account holder name').fill('Test only');
    await page.getByLabel('BSB').fill('000000');
    await page.getByLabel('Account number', { exact: true }).fill('00000000');
    await page.getByLabel('Confirm account number').fill('00000001');
    await see('The account numbers don’t match.');
    await page.getByLabel('Confirm account number').fill('00000000');
    await click('Confirm cancellation');
    await see(split ? 'Refund requested · $50.00' : 'Refund requested · $70.00');
    if ((await page.locator('body').innerText()).includes('00000000')) throw Error('Bank details on receipt');
  }
  await go('case=resume');
  await click('Choose another payment method');
  await see('How would you like to pay?');
  await go('credit=14975');
  await page.getByLabel('Card or digital wallet').check();
  if (!await button('Continue to pay').isDisabled()) throw Error('Accepted a below-minimum payment');
  await page.getByLabel('Bank transfer').check();
  await click('Create invoice for bank transfer');
  await see('$0.25');
  for (const mode of ['no-key', 'expired-login']) {
    await go('case=' + mode);
    await cancel();
    await see('Ask the club to contact me');
    if (await page.getByLabel('Request a refund').count()) throw Error('Unverified bank collection');
    await click('Keep membership');
    await see('How would you like to pay?');
  }
  await go('case=junior');
  await see('A verified parent');
  await go('case=former');
  await see('Rejoin the club');
  await go('case=admin');
  const requests = [];
  page.on('request', (request) => {
    if (request.method() !== 'GET' || request.url().includes('/functions/v1/')) requests.push(request.method());
  });
  await click('Preview member experience');
  await see('Member preview · Sample data');
  await page.getByLabel('Bank transfer').check();
  await click('Create invoice for bank transfer');
  await see('BFC-EXAMPLE');
  await click('Check payment status');
  await see('Invoice EXAMPLE');
  await click('Reset preview');
  await cancel();
  await page.getByLabel('Request a refund').check();
  if (await page.getByLabel('Account holder name').isEditable()) {
    throw Error('Preview requested banking details');
  }
  await click('Confirm cancellation');
  await see('Refund requested · $70.00');
  await page.getByLabel('Sample prepaid credit').selectOption('20000');
  await click('Renew using $150.00 credit');
  await see('Invoice EXAMPLE');
  await click('Close preview');
  if (requests.length) throw Error('Unexpected preview requests');
  await click('Preview renewals');
  await see('Guardian needed');
  await see('Check payment history');
  if ((await page.locator('body').innerText()).includes('undefined')) throw Error('Missing admin status');
  await page.getByRole('combobox', { name: 'Show', exact: true }).selectOption('refunds');
  await click('Charlie Smith');
  await see('Approve for processing');
  await page.getByText('Campaign settings').click();
  if (!await button('Enable campaign').isDisabled()) throw Error('Campaign gate');
  await page.getByText('Email previews').click();
  if (!await button('Send test invitation').isDisabled()) throw Error('Delivery gate');
};
