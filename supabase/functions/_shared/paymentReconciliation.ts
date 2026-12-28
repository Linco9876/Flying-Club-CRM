import { getStripeModeSettings } from './stripeMode.ts';
import { getConnectedStripeAccountId, stripeHeaders } from './stripeConnectAccount.ts';
const id = (value: any): string => typeof value === 'string' ? value : value?.id || '';
export const isReversalEvent = (type: string) => ['refund.created','refund.updated','refund.failed','charge.dispute.created','charge.dispute.updated','charge.dispute.closed','charge.dispute.funds_withdrawn','charge.dispute.funds_reinstated'].includes(type);
export function reversalSnapshot(event: any, object: any, paymentIntent: any, mode: string) {
 if (Boolean(event.livemode) !== (mode === 'live') || (object.livemode !== undefined && Boolean(object.livemode) !== (mode === 'live')) || (paymentIntent?.livemode !== undefined && Boolean(paymentIntent.livemode) !== (mode === 'live'))) throw new Error('Stripe event mode mismatch.');
 if (!event.id || !object.id || !Number.isSafeInteger(object.amount) || object.amount < 0 || !object.currency || !Number.isSafeInteger(event.created)) throw new Error('Invalid Stripe reversal details.');
 return {eventId:event.id,account:event.account || '',mode,objectId:object.id,kind:event.type.startsWith('refund.')?'refund':'dispute',paymentIntentId:id(object.payment_intent)||id(paymentIntent),invoiceId:paymentIntent?.metadata?.xero_invoice_id || '',amountCents:object.amount,currency:object.currency,status:object.status,created:event.created};
}
export async function ingestStripeReversal(client:any,event:any,mode:string,key:string) {
 const account = await getConnectedStripeAccountId(client, "reconcile", key.startsWith('rk_live_'));
 if ((event.account || null) !== account) throw new Error('Stripe reversal belongs to a different connected account.');
 const get = async(path:string) => {
  const response=await fetch(`https://api.stripe.com/v1/${path}`,{headers:stripeHeaders(key,account)});
  if(!response.ok) throw new Error(`Unable to verify Stripe reversal (${response.status}).`);
  return await response.json();
 };
 const source=event.data.object;
 const object=await get(`${event.type.startsWith('refund.')?'refunds':'disputes'}/${encodeURIComponent(source.id)}`);
 let intentId=id(object.payment_intent);
 if(!intentId && id(object.charge)) intentId=id((await get(`charges/${encodeURIComponent(id(object.charge))}`)).payment_intent);
 const intent=intentId ? await get(`payment_intents/${encodeURIComponent(intentId)}`) : null;
 // A direct account can also take unrelated payments outside the portal.
 if (key.startsWith('rk_live_') && !isPortalIntent(intent)) return false;
 const snapshot=reversalSnapshot(event,object,intent,mode);
 // Checkout metadata is not automatically copied to the PaymentIntent.
 if(!snapshot.invoiceId && intentId) {
  const {data,error}=await client.from('xero_invoice_portal_payments').select('xero_invoice_id').eq('stripe_payment_intent_id',intentId).eq('stripe_mode',mode).limit(1);
  if(error)throw error;
  snapshot.invoiceId=data?.[0]?.xero_invoice_id || '';
 }
 const {error}=await client.rpc('record_payment_reversal',{p_event:snapshot});
 if(error) throw error;
 return true;
}
export function isPortalIntent(intent:any) {
 const meta = intent?.metadata;
 return Boolean(meta?.bfc_portal === "1" || meta?.renewal_order ||
   ["flight_log_off_session", "xero_invoice_payment", "membership_invoice_auto_payment", "membership_direct_payment"].includes(meta?.crm_payment_type));
}
export async function assertNoPaymentReconciliationHold(client:any,filter:{flightId?:string;invoiceId?:string}) {
 let {mode}=await getStripeModeSettings(client);
 if(filter.flightId) {
  const {data:flight,error}=await client.from('flight_logs').select('stripe_mode').eq('id',filter.flightId).single();
  if(error)throw error;
  if(flight?.stripe_mode==='live'||flight?.stripe_mode==='test') mode=flight.stripe_mode;
 }
 let q=client.from('payment_reconciliation_cases').select('id').eq('status','open').eq('mode',mode);
 if(filter.flightId) q=q.eq('flight_log_id',filter.flightId);
 else if(filter.invoiceId) q=q.eq('invoice_id',filter.invoiceId);
 else throw new Error('Missing payment reconciliation target.');
 const {data,error}=await q.limit(1);
 if(error) throw error;
 if(data?.length) throw new Error('A refund or dispute requires administrator reconciliation before another payment can be collected.');
}
