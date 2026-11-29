export type FlightBillingChoice = 'prepaid' | 'pending_topup' | 'payg_credit' | 'payg_no_credit' | 'other';
export function flightCreditPlan(input: { choice: string; available: number; invoiceDue: number; cost: number; hasInvoice: boolean; enabled: boolean; splitCap?: number | null }) {
  for (const amount of [input.available,input.invoiceDue,input.cost]) if (!Number.isFinite(amount) || amount<0) throw new Error('Could not confirm a valid flight charge and credit balance.');
  if (!['prepaid','pending_topup','payg_credit','payg_no_credit','other'].includes(input.choice)) throw new Error('Unknown flight billing choice.');
  const requiredCredit = input.splitCap ?? input.cost;
  if (input.choice==='prepaid' && input.enabled && !input.hasInvoice && input.available+0.005<requiredCredit) {
    throw new Error(input.splitCap == null
      ? 'Credit changed before invoicing. Choose whole-flight PAYG or record an offline top-up; no discounted invoice was raised.'
      : 'Credit can no longer cover the approved prepaid portion. Review the split before invoicing.');
  }
  const wantsCredit=['prepaid','pending_topup','payg_credit'].includes(input.choice) || (input.splitCap != null && input.splitCap>0);
  const amount=input.enabled && wantsCredit ? Math.min(input.available,input.invoiceDue,input.splitCap ?? Infinity) : 0;
  return {amount:Math.round(amount*100)/100, awaitingTopup:input.choice==='pending_topup' && input.invoiceDue>0.005};
}
