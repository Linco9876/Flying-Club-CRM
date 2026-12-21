export function voucherSaleFundingIssue(voucher: {
  payment_source?: string | null;
  xero_sale_journal_id?: string | null;
  xero_sale_bank_transaction_id?: string | null;
}) {
  if (voucher.xero_sale_journal_id || voucher.xero_sale_bank_transaction_id || voucher.payment_source === 'stripe') return null;
  if (voucher.payment_source === 'prepaid') {
    return 'Verify the member’s prepaid funding directly in Xero before recording this voucher sale.';
  }
  if (voucher.payment_source === 'manual') return 'Record the confirmed voucher payment against the correct bank or cash account in Xero.';
  if (voucher.payment_source === 'waived') return 'Review the complimentary voucher in Xero.';
  return 'The voucher payment source needs review in Xero.';
}
