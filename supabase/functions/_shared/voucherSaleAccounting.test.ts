import { assertEquals } from 'jsr:@std/assert';
import { voucherSaleFundingIssue } from './voucherSaleAccounting.ts';

Deno.test('a recorded portal payment does not prove voucher prepaid funds were used in Xero', () => {
  assertEquals(Boolean(voucherSaleFundingIssue({ payment_source: 'prepaid' })), true);
  assertEquals(Boolean(voucherSaleFundingIssue({ payment_source: 'manual' })), true);
  assertEquals(Boolean(voucherSaleFundingIssue({ payment_source: 'waived' })), true);
  assertEquals(voucherSaleFundingIssue({ payment_source: 'stripe' }), null);
  assertEquals(voucherSaleFundingIssue({ payment_source: 'prepaid', xero_sale_journal_id: 'existing-sale' }), null);
  assertEquals(voucherSaleFundingIssue({ payment_source: 'manual', xero_sale_bank_transaction_id: 'existing-receipt' }), null);
});
