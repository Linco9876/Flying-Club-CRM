import { assertNoPaymentReconciliationHold } from './paymentReconciliation.ts';
/** Check before calling any external payment API, not only when storing a receipt. */
export async function splitPaymentLimit(client: any, flightId: string, methodId?: string): Promise<number | null> {
  await assertNoPaymentReconciliationHold(client, {flightId});
  const { data: flight, error } = await client.from('flight_logs').select('charge_split_status,has_shared_charge').eq('id', flightId).single();
  if (error) throw error;
  if (flight.has_shared_charge) throw new Error('Use the individual payer invoices for this shared flight charge.');
  if (!flight.charge_split_status) return null;
  if (flight.charge_split_status !== 'approved') throw new Error('Split charges are awaiting admin approval. No payment or invoice can be created.');
  if (!methodId) return null;
  const { data: approval, error: approvalError } = await client.from('flight_charge_split_approvals').select('allocations').eq('flight_log_id', flightId).single();
  if (approvalError) throw approvalError;
  const cap = approval.allocations.filter((r: any) => r.destination === 'payment' && r.paymentMethodId === methodId).reduce((sum: number, r: any) => sum + Math.round(Number(r.amount) * 100), 0);
  const { data: transactions, error: txError } = await client.from('account_transactions').select('amount').eq('flight_log_id', flightId).eq('payment_method_id', methodId).eq('type', 'flight_charge').neq('verified_status', 'rejected');
  if (txError) throw txError;
  const paid = (transactions || []).reduce((sum: number, r: any) => sum + Math.round(Number(r.amount) * 100), 0);
  return Math.max(0, cap - paid);
}
