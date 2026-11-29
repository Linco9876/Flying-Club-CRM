import { assertEquals, assertThrows } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { groundSessionInvoiceAmounts, groundInvoicePaymentStatus } from './groundSessionInvoice.ts';
Deno.test('exam uses one fixed GST-inclusive invoice charge regardless of duration',()=>{
 for(const duration of [.25,1,2.25]) assertEquals(groundSessionInvoiceAmounts(140,duration,true),{quantity:1,unitAmount:140});
});
Deno.test('hourly invoices preserve the calculated total',()=>{
 const line=groundSessionInvoiceAmounts(187.5,1.25,false);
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
