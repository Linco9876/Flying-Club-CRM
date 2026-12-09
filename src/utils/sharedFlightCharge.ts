export interface SharedFlightChargeRequest {
  payerId: string;
  amountCents: number;
  totalCents: number;
}

export interface SharedFlightChargeDraft {
  payerId: string;
  editedAmount?: { payer: 'primary' | 'second'; dollars: string };
}

export function sharedFlightAmounts(total: number, editedAmount?: SharedFlightChargeDraft['editedAmount']) {
  const totalCents = Math.round(total * 100);
  if (!Number.isSafeInteger(totalCents) || totalCents < 2) {
    return { totalCents, primaryCents: null, secondCents: null };
  }
  if (!editedAmount) {
    const secondCents = Math.floor(totalCents / 2);
    return { totalCents, primaryCents: totalCents - secondCents, secondCents };
  }
  if (!/^\d+(?:\.\d{0,2})?$/.test(editedAmount.dollars)) {
    return { totalCents, primaryCents: null, secondCents: null };
  }
  const editedCents = Math.round(Number(editedAmount.dollars) * 100);
  if (editedCents <= 0 || editedCents >= totalCents) {
    return { totalCents, primaryCents: null, secondCents: null };
  }
  const secondCents = editedAmount.payer === 'second' ? editedCents : totalCents - editedCents;
  return { totalCents, primaryCents: totalCents - secondCents, secondCents };
}
