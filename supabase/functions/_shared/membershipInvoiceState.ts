import { membershipFeeIsCovered } from './membershipRenewal.ts';
export async function syncMembershipInvoiceState(admin: any, invoiceId: string, invoice: any) {
  const {data:period,error}=await admin.from('membership_financial_periods').select('id,amount_due,membership_fee_amount,scholarship_contribution_amount,fee_disposition').eq('xero_invoice_id',invoiceId).maybeSingle();
  if(error)throw error;
  if(!period || ['waived','fee_exempt','ceased'].includes(period.fee_disposition))return;
  const donation=Number(period.scholarship_contribution_amount||0);
  const cleared=membershipFeeIsCovered(invoice,Number(period.membership_fee_amount??(Number(period.amount_due)-donation)),donation);
  const now=new Date().toISOString();
  const {error:saveError}=await admin.from('membership_financial_periods').update({xero_amount_due:Number(invoice.AmountDue),xero_invoice_status:invoice.Status,xero_last_synced_at:now,xero_sync_error:null,fee_disposition:cleared?'paid':'invoiced',financially_cleared_at:cleared?now:null,updated_at:now}).eq('id',period.id);
  if(saveError)throw saveError;
}
