import { resolveMembershipRevenueMapping } from './membershipBilling.ts';
export type ReviewRow = { key:string; label:string; source:string; required:boolean; config:Record<string,unknown>; issues:string[] };
const clean=(v:unknown)=>String(v??'').trim();
export const stable=(v:any):string=>JSON.stringify(v, Object.keys(v).sort());
export function buildAccountingReview({settings:s,membership:m,classes,types,accounts,controls,groundRates=[]}:any):ReviewRow[]{
 const rows:ReviewRow[]=[];
 const add=(key:string,label:string,source:string,code:string,item:string,tax:string|null,required:boolean,extra:any={})=>{
  const a=accounts.find((a:any)=>a.code===code);
  const actualTax=tax===null?clean(a?.taxType):tax;
  const config={accountCode:code,accountId:clean(a?.accountId),accountType:clean(a?.type),accountStatus:clean(a?.status),itemCode:item,taxType:actualTax,...extra};
  const issues=[];
  if(!code||!a||a.status!=='ACTIVE')issues.push('Select an active Xero account in the source settings.');
  if(a&&((key.startsWith('membership:')||key.startsWith('flight:')||key.startsWith('ground:'))&&!['REVENUE','SALES','OTHERINCOME'].includes(a.type)))issues.push('This transaction needs an income account.');
  if(!actualTax)issues.push('The account needs a GST treatment in Xero.');
  rows.push({key,label,source,required,config,issues});
 };
 for(const c of classes.filter((c:any)=>c.is_active&&!c.is_fee_exempt&&c.code!=='life')){
  const r=resolveMembershipRevenueMapping({membershipClass:c,settings:m});
  add(`membership:${c.id}`,`${c.name} membership`,'Membership settings → membership type',r.membershipAccountCode,r.membershipItemCode,null,Boolean(m.application_invoicing_enabled||m.renewal_automation_enabled));
 }
 const donation=resolveMembershipRevenueMapping({settings:m});
 add('scholarship','Scholarship contributions','Membership settings → scholarship contribution',donation.scholarshipAccountCode,donation.scholarshipItemCode,null,Boolean(m.application_invoicing_enabled&&m.scholarship_contribution_available));
 const groundTypes = new Set(groundRates.map((rate: { flight_type_id: string }) => rate.flight_type_id));
 for(const t of types){
  add(`flight:${t.id}`,`${t.name} flight income`,t.xero_account_code?'Payment types → accounting code':'Xero settings → default flight income',clean(t.xero_account_code)||clean(s.revenue_account_code),clean(t.xero_item_code),clean(s.tax_type)||null,Boolean(controls.flight_invoicing_enabled),{lineAmountType:'Inclusive'});
  add(`ground:${t.id}`,`${t.name} ground-session income`,t.xero_account_code?'Payment types → accounting code':'Xero settings → default flight income',clean(t.xero_account_code)||clean(s.revenue_account_code),clean(t.xero_item_code),clean(s.tax_type)||null,t.active===true&&groundTypes.has(t.id),{lineAmountType:'Inclusive'});
 }
 // Disabled workflows remain visible, but missing accounts do not block approval.
 for(const [key,label,field] of [['topup','Top-up receipts','topup_receipt_account_code'],['voucher','Gift voucher liability','voucher_account_code'],['stripe','Stripe payment receipts','stripe_payment_account_code']] as const){
  add(key,label,'Xero integration → account settings',clean(s[field]),'', 'NONE',false,
   Object.fromEntries((key==='topup'?['topup_receipt_account_code','stripe_payment_account_code']:key==='voucher'?['voucher_account_code','revenue_account_code','topup_account_code','stripe_payment_account_code','tax_type']:['stripe_payment_account_code','stripe_fee_expense_account_code']).map(k=>[k,clean(s[k])])));
 }
 if (s.voucher_revenue_account_code) {
  const voucher = rows.find(row => row.key === 'voucher')!;
  const revenue = accounts.find((account:any) => account.code === s.voucher_revenue_account_code);
  const clearing = accounts.find((account:any) => account.code === s.stripe_payment_account_code);
  Object.assign(voucher.config, {
   voucherRevenueAccountCode: clean(s.voucher_revenue_account_code),
   voucherRevenueAccountId: clean(revenue?.accountId),
   stripeClearingAccountId: clean(clearing?.accountId),
   saleTaxType: 'NONE',
   redemptionTaxType: 'NONE',
  });
  if (!['CURRLIAB','LIABILITY','TERMLIAB'].includes(String(voucher.config.accountType))) voucher.issues.push('Select the active gift voucher liability account.');
  if (!revenue || revenue.status !== 'ACTIVE' || !['REVENUE','SALES','OTHERINCOME'].includes(revenue.type)) voucher.issues.push('Select an active voucher redemption income account.');
  if (!clearing || clearing.status !== 'ACTIVE' || clearing.type !== 'BANK') voucher.issues.push('Select an active Stripe clearing bank account.');
  voucher.required = Boolean(s.sync_gift_vouchers && s.voucher_sync_enabled_at);
 }
 return rows;
}
export function reviewState(row:ReviewRow,entries:any[]=[]){
 const entry=entries.find(e=>e.purpose===row.key&&e.metadata?.reviewSchema===1);
 if(row.issues.length)return 'Needs setup';
 if(!entry)return 'Not reviewed';
 return stable(entry.metadata.config)===stable(row.config)?'Approved':'Changed since approval';
}
export function selectAccountingDraftRows(rows: ReviewRow[], approved: any[], includeOptional: boolean, selectedKey: string) {
 const invalid = rows.filter(row => row.issues.length && (row.required || row.key === selectedKey));
 if (invalid.length) throw new Error(`Fix the accounting settings for ${invalid.map(row => row.label).join(', ')} before saving a review.`);
 return rows.filter(row => !row.issues.length &&
  (row.required || row.key === selectedKey || includeOptional || reviewState(row, approved) === 'Approved'));
}
export function assertReviewRows(rows:ReviewRow[],entries:any[],keys:string[]){
 for(const key of keys){const row=rows.find(r=>r.key===key);
  if(!row||reviewState(row,entries)!=='Approved')throw Object.assign(new Error(`Accounting review required: ${row?.label||key}. Settings are missing, changed or not approved. Review and approve accounting settings in Integrations before retrying. Existing invoices are unchanged.`),{queueStatus:'needs_review'});
 }
}
export async function loadAccountingReview(db:any,ctx:any,accounts:any[]){
 const results=await Promise.all([
  db.from('xero_sync_settings').select('*').eq('id',true).single(),
  db.from('membership_settings').select('*').eq('id',true).single(),
  db.from('membership_classes').select('*'),
  db.from('flight_types').select('id,name,active,xero_account_code,xero_item_code'),
  db.from('financial_operation_controls').select('*').eq('id',true).single(),
  db.from('ground_session_rates').select('flight_type_id,ground_session_description_options!inner(active)')
   .eq('enabled',true).gt('hourly_rate',0).eq('ground_session_description_options.active',true),
 ]);
 for(const r of results)if(r.error)throw r.error;
 return buildAccountingReview({settings:results[0].data,membership:results[1].data,classes:results[2].data,types:results[3].data,controls:results[4].data,groundRates:results[5].data,accounts});
}
export async function approvedAccountingReview(db:any,tenant:string){
 const {data,error}=await db.from('xero_mapping_versions').select('*,xero_mapping_entries(*)').eq('tenant_id',tenant).eq('status','approved').lte('effective_from',new Date().toISOString()).order('version',{ascending:false}).limit(1).maybeSingle();
 if(error)throw error;return data;
}
export async function assertAccountingReview(db:any,ctx:any,accounts:any[],keys:string[],expected:Record<string,Record<string,unknown>>={}){
 const [rows,approved]=await Promise.all([loadAccountingReview(db,ctx,accounts),approvedAccountingReview(db,ctx.connection.tenant_id)]);
 assertReviewRows(rows,approved?.xero_mapping_entries||[],keys);
 for(const [key,values] of Object.entries(expected)){
  const row=rows.find(r=>r.key===key);
  if(!row||Object.entries(values).some(([field,value])=>row.config[field]!==value))throw Object.assign(new Error(`Accounting review required: ${row?.label||key}. Settings changed while the transaction was being prepared; retry after review.`),{queueStatus:'needs_review'});
 }
 return approved.id;
}

export async function approvedAccountingRow(db: any, ctx: any, accounts: any[], key: string) {
 const [rows, approved] = await Promise.all([
  loadAccountingReview(db, ctx, accounts), approvedAccountingReview(db, ctx.connection.tenant_id),
 ]);
 assertReviewRows(rows, approved?.xero_mapping_entries || [], [key]);
 return rows.find(row => row.key === key)!;
}

export async function approvedRevenueAccount(db: any, ctx: any, accounts: any[], key: string, itemCode: string) {
 const row = await approvedAccountingRow(db, ctx, accounts, key);
 if (row.config.itemCode !== itemCode) {
  throw Object.assign(new Error(`Accounting review required: ${row.label}. The item code changed while this invoice was being prepared. Preview the charge again.`), { queueStatus: 'needs_review' });
 }
 return { accountCode: clean(row.config.accountCode), taxType: clean(row.config.taxType) };
}
