import { assertEquals, assertThrows } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { groundSessionInvoiceAmounts, groundInvoicePaymentStatus, groundSessionCreditBlocked, verifyGroundSessionInvoice } from './groundSessionInvoice.ts';
Deno.test('exam uses one fixed GST-inclusive invoice charge regardless of duration',()=>{
 for(const duration of [.25,1,2.25]) assertEquals(groundSessionInvoiceAmounts(140,duration,true),{quantity:1,unitAmount:140});
});
Deno.test('hourly invoices preserve the calculated total',()=>{
 const line=groundSessionInvoiceAmounts(187.5, 1.25, false, 150);
 assertEquals(line,{quantity:1.25,unitAmount:150});
 assertEquals(line.quantity*line.unitAmount,187.5);
 assertThrows(()=>groundSessionInvoiceAmounts(0,1,true));
});
Deno.test('prepaid selection is not payment evidence; live Xero balance determines settlement',()=>{
 for(const invoice of [{},{AmountDue:null},{AmountDue:140},{AmountDue:'oops'},{Status:'AUTHORISED',AmountDue:40}])assertEquals(groundInvoicePaymentStatus(invoice),'pending');
 assertEquals(groundInvoicePaymentStatus({Status:'PAID',AmountDue:0}),'paid');
 assertEquals(groundInvoicePaymentStatus({Status:'AUTHORISED',AmountDue:0}),'paid');
});

Deno.test('voided, deleted and draft invoices are not settled payments even with zero balance',()=>{
 for(const Status of ['VOIDED','DELETED','DRAFT','SUBMITTED',''])assertEquals(groundInvoicePaymentStatus({Status,AmountDue:0}),'pending');
 assertEquals(groundInvoicePaymentStatus({Status:'AUTHORISED',AmountDue:''}),'pending');
});

Deno.test('hourly sessions preserve the configured rate when the invoice rounds to cents', () => {
  assertEquals(groundSessionInvoiceAmounts(25.01, 0.25, false, 100.02), { quantity: 0.25, unitAmount: 100.02 });
  assertThrows(() => groundSessionInvoiceAmounts(25, 0.25, false, 100.02));
});

Deno.test('recovery and credit require a matching Xero invoice and accounting lines', () => {
  const approved = {
    Type: 'ACCREC', CurrencyCode: 'AUD', Reference: 'Ground - Pilot - GS-123',
    LineAmountTypes: 'Inclusive', Contact: { ContactID: 'contact-id' },
    LineItems: [{ AccountCode: '280', TaxType: 'OUTPUT', ItemCode: 'AIRCRAFT TRAINING PREPAID', Quantity: 0.5, UnitAmount: 140 }],
  };
  const invoice = { ...approved, InvoiceID: 'invoice-id', InvoiceNumber: 'INV-123', Status: 'AUTHORISED', Total: 70 };
  verifyGroundSessionInvoice(invoice, approved, 70);
  verifyGroundSessionInvoice({
    ...invoice, LineItems: [{ ...invoice.LineItems[0], ItemCode: 'Aircraft Training Prepaid' }],
  }, approved, 70);
  for (const different of [
    { Reference: 'another session' }, { Status: 'DRAFT' }, { CurrencyCode: 'USD' }, { Total: 70.01 },
    { Contact: { ContactID: 'wrong-contact' } }, { LineItems: [{ ...invoice.LineItems[0], TaxType: 'NONE' }] },
    { LineItems: [{ ...invoice.LineItems[0], ItemCode: 'Aircraft Training Non Prepaid' }] },
    { LineItems: [{ ...invoice.LineItems[0], ItemCode: '' }] },
  ]) assertThrows(() => verifyGroundSessionInvoice({ ...invoice, ...different }, approved, 70));
});

Deno.test('a completed partial credit can be followed by another, but unresolved or recorded cash payments hold new credit', () => {
  const partial = { credit_requested_by: 'admin', xero_sync_status: 'synced', xero_payment_id: 'credit-allocation:source-1' };
  assertEquals(groundSessionCreditBlocked({}), false);
  assertEquals(groundSessionCreditBlocked(partial), false);
  assertEquals(groundSessionCreditBlocked({ ...partial, xero_sync_status: 'syncing' }), true);
  assertEquals(groundSessionCreditBlocked({ ...partial, xero_sync_status: 'needs_review' }), true);
  assertEquals(groundSessionCreditBlocked({ ...partial, xero_payment_id: null }), true);
  assertEquals(groundSessionCreditBlocked({ xero_payment_id: 'payment-1' }), true);
});
