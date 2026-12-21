import { assertEquals, assertRejects } from 'jsr:@std/assert';
import { readFlightInvoicePreviewReference, reuseFlightApprovalReads } from './xeroFlightInvoiceFormat.ts';

Deno.test('approval reuses the payer/day listing only until a Xero write', async () => {
  let requests = 0;
  const request = reuseFlightApprovalReads(async () => ++requests);
  const listing = { path: 'Invoices?where=example&page=1' };
  assertEquals(await request(listing), 1);
  assertEquals(await request(listing), 1);
  assertEquals(await request({ path: 'Invoices/invoice-id' }), 2);
  assertEquals(await request({ path: 'Invoices/invoice-id' }), 3);
  await request({ method: 'POST', path: 'Invoices' });
  assertEquals(await request(listing), 5);
});

Deno.test('failed requests are not reused in invoice approval', async () => {
  let requests = 0;
  const request = reuseFlightApprovalReads(async () => {
    if (++requests === 1) throw new Error('Provider unavailable');
    return requests;
  });
  const contact = { path: 'Contacts/example' };
  await assertRejects(() => request(contact), Error, 'Provider unavailable');
  assertEquals(await request(contact), 2);
});

Deno.test('preview reference reads share in-flight requests only for the same tenant and resource', async () => {
  let requests = 0;
  const read = async () => ++requests;
  assertEquals(await Promise.all([
    readFlightInvoicePreviewReference('tenant-a', 'Accounts', read),
    readFlightInvoicePreviewReference('tenant-a', 'Accounts', read),
    readFlightInvoicePreviewReference('tenant-b', 'Accounts', read),
    readFlightInvoicePreviewReference('tenant-a', 'Contacts/example', read),
  ]), [1, 1, 2, 3]);
});

Deno.test('a failed preview reference read can be retried', async () => {
  const read = () => readFlightInvoicePreviewReference('tenant-c', 'Accounts', async () => {
    throw new Error('Provider unavailable');
  });
  await assertRejects(read, Error, 'Provider unavailable');
  assertEquals(await readFlightInvoicePreviewReference('tenant-c', 'Accounts', async () => ['account']), ['account']);
});
