export interface PaymentAccount { accountId: string; code?: string; name?: string; type: string; status: string; enablePaymentsToAccount?: boolean; }
export function resolveReceiptAccount(accounts: PaymentAccount[], reference: string) {
  if (!reference.trim()) throw new Error('Configure a Xero receipt account for this payment method.');
  const account = accounts.find(a => a.accountId === reference.trim() || (a.code && a.code === reference.trim()));
  if (!account || account.status !== 'ACTIVE') throw new Error('The mapped receipt account is missing or archived in the connected Xero organisation.');
  if (account.type !== 'BANK' && !(account.type === 'CURRENT' && account.enablePaymentsToAccount)) throw new Error('Choose a bank account or payment-enabled current-asset clearing account. Revenue, expense and liability accounts cannot receive these payments.');
  return { AccountID: account.accountId };
}

export function resolveRawReceiptAccount(accounts: any[], reference:string) {
 return resolveReceiptAccount(accounts.map(a=>({accountId:a.AccountID,code:a.Code,name:a.Name,type:a.Type,status:a.Status,enablePaymentsToAccount:a.EnablePaymentsToAccount})),reference);
}
