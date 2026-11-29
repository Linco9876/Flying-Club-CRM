export const groundSessionInvoiceAmounts = (cost: number, hours: number, fixed: boolean) => {
  if (!Number.isFinite(cost) || cost <= 0) throw new Error('This ground session has no billable amount.');
  if (!Number.isFinite(hours) || hours <= 0) throw new Error('Ground session duration must be positive.');
  return { quantity: fixed ? 1 : hours, unitAmount: fixed ? cost : Math.round(cost / hours * 10000) / 10000 };
};

export const groundInvoicePaymentStatus = (invoice: { Status?: string; AmountDue?: number | string | null }) => {
  const due = invoice.AmountDue;
  const status = String(invoice.Status || "").toUpperCase();
  if (!["PAID", "AUTHORISED"].includes(status)) return "pending";
  return status === 'PAID' || (due !== null && due !== undefined && String(due).trim() !== "" && Number.isFinite(Number(due)) && Number(due) <= 0.005) ? 'paid' : 'pending';
};
