import { validateManualMembershipInvoice as validate, membershipInvoiceCandidates as candidates } from './manualMembershipInvoice.ts';
const ok=(value:unknown)=>{if(!value)throw Error('Assertion failed')};
const fails=(fn:()=>unknown)=>{let threw=false;try{fn()}catch{threw=true}ok(threw)};
const period={fee_disposition:'invoice_required',amount_due:94.93};const member={legal_status:'current'};const cls={is_fee_exempt:false};
Deno.test('only unpaid eligible membership with confirmed amount and valid due date',()=>{
 validate(period,member,cls,94.93,'2026-11-13','2026-11-13');
 for(const p of [{...period,fee_disposition:'paid'},{...period,fee_disposition:'waived'},{...period,xero_invoice_id:'existing'},{...period,amount_due:0}])fails(()=>validate(p,member,cls,94.93,'2026-11-13','2026-11-13'));
 fails(()=>validate(period,{legal_status:'ceased'},cls,94.93,'2026-11-13','2026-11-13'));
 fails(()=>validate(period,member,cls,90,'2026-11-13','2026-11-13'));
 for(const date of ['2026-11-12','2027-02-30','invalid'])fails(()=>validate(period,member,cls,94.93,date,'2026-11-13'));
});
Deno.test('recovery and duplicate detection include paid, draft and legacy membership references',()=>{
 const base={Type:'ACCREC',Contact:{ContactID:'member'},Status:'PAID',DateString:'2026-10-23'};
 const invoices=[{...base,Reference:'exact'},{...base,Reference:'Membership'},{...base,Status:'DRAFT',LineItems:[{AccountCode:'210.1'}]},{...base,DateString:undefined,Date:'/Date(1792713600000+0000)/',LineItems:[{Description:'Full membership'}]},{...base,Status:'VOIDED',Reference:'Membership'},{...base,Contact:{ContactID:'other'},Reference:'Membership'},{...base,DateString:'2025-01-01',Reference:'Membership'}];
 const result=candidates(invoices,'exact','member','2026-05-17','210.1');ok(result.exact.length===1);ok(result.others.length===3);
});
Deno.test('manual endpoint is isolated from payment, contact mutation, email and queue execution',async()=>{
 const source=(await Deno.readTextFile(new URL('../xero-sync/index.ts',import.meta.url))).replaceAll('\r\n','\n');
 const block=source.split('if (action === "manual-membership-invoice") {')[1].split('if (action === "create-membership-invoice")')[0];
 for(const forbidden of ['collectMembershipInvoice(','syncMemberContact(','/Email','queueMembershipBilling(','processQueueRecord('])ok(!block.includes(forbidden));
 for(const required of ['auth.actorType === "worker"','assertContactManagementConnection(ctx.connection)','claim_membership_invoice','expectedAmount','membershipInvoiceCandidates','idempotencyKey:','manual_membership_invoice_requests','ItemCode:mapping.membershipItemCode','ItemCode:mapping.scholarshipItemCode','UnitAmount:fee,AccountCode:accountCode,TaxType:account.TaxType','if(!invoice){\n          await ensureMembershipSalesItem'])ok(block.includes(required));
 ok(source.includes("!['manage-member-contact','manual-membership-invoice','preview-membership-credit','apply-membership-credit','clean-membership-reference','process-membership-applications','retry-reviewed-membership-applications'].includes(action)) await assertBillingActionsEnabled"));
});
Deno.test('clean reference recovery accepts legacy ID reference only for the same contact',()=>{
 const base={Type:'ACCREC',Contact:{ContactID:'member'},Status:'AUTHORISED',DateString:'2026-11-13'};
 const invoices=[{...base,Reference:'BFC membership 2026/27 [period]'},{...base,Reference:'BFC membership 2026/27',Contact:{ContactID:'another'}}];
 const result=candidates(invoices,'BFC membership 2026/27','member','2026-05-17','210.1','BFC membership 2026/27 [period]');
 ok(result.exact.length===1&&result.others.length===0);
});
