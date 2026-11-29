import {processMembershipApplications} from './membershipApplicationBilling.ts';
import {membershipApplicationEmail} from './membershipApplicationEmail.ts';
const ok=(v:unknown)=>{if(!v)throw Error('Assertion failed');};
function fixture(options:{enabled?:boolean;matches?:any[];emailFails?:boolean;empty?:boolean}={}) {
 const job:any={application_id:'app',user_id:'user',financial_year_start:'2026-07-01',financial_year_end:'2027-06-30',fee_amount:94.93,donation_amount:5,amount:99.93,due_date:'2026-11-27',status:'queued',attempts:0,email_status:'queued',created_at:'2026-11-13T00:00:00Z'};
 const rows:Record<string,any[]>={membership_settings:[{id:true,application_invoicing_enabled:options.enabled!==false,xero_scholarship_account_code:'scholarship',xero_membership_item_code:'full-item',xero_scholarship_item_code:'scholarship-item'}],membership_application_billing:options.empty?[]:[job],membership_applications:[{id:'app',status:'pending',membership_class_id:'full',residential_address:'Test road'}],users:[{id:'user',name:'Test Applicant',email:'test@example.com'}],membership_classes:[{id:'full',name:'Full',xero_account_code:'membership'}],membership_status_events:[],membership_invoice_locks:[]};
 let invoice:any=null,creates=0,contacts=0,emails=0;const rpcs:string[]=[];
 const db:any={auth:{admin:{getUserById:async()=>({data:{user:{email:'test@example.com',email_confirmed_at:'2026-11-13'}}})}},rpc:async(name:string)=>{rpcs.push(name);return{data:true};},from:(table:string)=>{
  const filters:Array<(r:any)=>boolean>=[];
  let mode='select',payload:any;
  const q:any={select:()=>q,eq:(k:string,v:any)=>{filters.push(r=>r[k]===v);return q;},in:(k:string,v:any[])=>{filters.push(r=>v.includes(r[k]));return q;},lte:()=>q,order:()=>q,limit:()=>q,update:(p:any)=>{mode='update';payload=p;return q;},insert:(p:any)=>{mode='insert';payload=p;return q;},delete:()=>{mode='delete';return q;},single:()=>q.then((r:any)=>({...r,data:r.data[0]})),then:(resolve:any)=>{
   const data=rows[table].filter(r=>filters.every(f=>f(r)));
   if(mode==='insert')rows[table].push(payload);
   if(mode==='update')data.forEach(r=>Object.assign(r,payload));
   return Promise.resolve({data:structuredClone(data),error:null}).then(resolve);
  }};return q;
 }};
 const ensured:any[]=[];
 const deps:any={db,assertMapping:async()=>{},ensureSalesItem:async(item:any)=>{ensured.push(item);},ctx:{connection:{tenant_id:'tenant'}},searchContacts:async()=>options.matches??[],linkContact:async()=>{rows.users[0].xero_contact_id='contact';},request:async(a:any)=>{
  if(a.path==='Contacts'){contacts++;return{Contacts:[{ContactID:'contact',ContactStatus:'ACTIVE'}]};}
  if(a.path.startsWith('Contacts/'))return{Contacts:[{ContactID:'contact',ContactStatus:'ACTIVE'}]};
  if(a.path==='Accounts')return{Accounts:['membership','scholarship'].map(Code=>({Code,Status:'ACTIVE',Type:'REVENUE',TaxType:'OUTPUT'}))};
  if(a.path==='Invoices'){creates++;invoice={...a.body.Invoices[0],InvoiceID:'invoice',InvoiceNumber:'INV-TEST',Total:99.93,AmountDue:99.93};return{Invoices:[invoice]};}
  if(a.path.endsWith('/OnlineInvoice'))return{OnlineInvoices:[{OnlineInvoiceUrl:'https://in.xero.com/test'}]};
  if(a.path.startsWith('Invoices?'))return{Invoices:invoice?[invoice]:[]};
  if(a.path==='Invoices/invoice')return{Invoices:[invoice]};
  throw Error('Unexpected Xero call '+a.path);
 }};
 const originalFetch=globalThis.fetch;
 const install=()=>{
  Deno.env.set('BREVO_API_KEY','mock');
  globalThis.fetch=async(input)=>{
   const url=new URL(input instanceof Request ? input.url : String(input));
   if(url.hostname==='api.brevo.com'){
    emails++;
    if(options.emailFails)throw Error('network lost');
    return new Response(JSON.stringify({messageId:'test-email'}),{status:201});
   }
   return new Response('{}',{status:200});
  };
 };
 const restore=()=>{globalThis.fetch=originalFetch;Deno.env.delete('BREVO_API_KEY');};
 return {deps,rows,job,install,restore,counts:()=>({creates,contacts,emails}),rpcs,ensured,invoice:()=>invoice};
}
Deno.test('no application or disabled setting cannot create contacts, invoices or emails',async()=>{
 for(const options of [{empty:true},{enabled:false}]){const f=fixture(options);f.install();try{await processMembershipApplications(f.deps);ok(JSON.stringify(f.counts())==='{"creates":0,"contacts":0,"emails":0}');}finally{f.restore();}}
});
Deno.test('submitted application creates one invoice and branded email; approval is unchanged',async()=>{
 const f=fixture();f.install();try{
  await processMembershipApplications(f.deps);ok(f.counts().creates===1&&f.counts().contacts===1&&f.counts().emails===1);
  ok(f.job.status==='invoiced'&&f.job.email_status==='sent'&&f.rows.membership_applications[0].status==='pending');
  await processMembershipApplications(f.deps);ok(f.counts().creates===1&&f.counts().emails===1);
  ok(!f.rpcs.some(n=>/commence|decide/.test(n)));
 }finally{f.restore();}
});
Deno.test('ambiguous contact match stops without creating an invoice or email',async()=>{
 const f=fixture({matches:[{ContactID:'one'},{ContactID:'two'}]});f.install();try{await processMembershipApplications(f.deps);ok(f.job.status==='needs_review');ok(f.counts().creates===0&&f.counts().emails===0);}finally{f.restore();}
});
Deno.test('existing portal account reuses its linked Xero contact and invoices once',async()=>{
 const f=fixture();f.rows.users[0].xero_contact_id='contact';f.install();try{
  await processMembershipApplications(f.deps);
  await processMembershipApplications(f.deps);
  ok(f.counts().contacts===0&&f.counts().creates===1&&f.counts().emails===1);
  ok(f.invoice().Contact.ContactID==='contact');
  ok(f.rows.membership_applications[0].status==='pending');
 }finally{f.restore();}
});
Deno.test('existing portal account without a link reuses a unique matching Xero contact',async()=>{
 const f=fixture({matches:[{ContactID:'contact',Name:'Test Applicant'}]});f.install();try{
  await processMembershipApplications(f.deps);
  ok(f.counts().contacts===0&&f.counts().creates===1&&f.counts().emails===1);
  ok(f.rows.users[0].xero_contact_id==='contact');
 }finally{f.restore();}
});
Deno.test('uncertain email outcome cannot cause an automatic duplicate',async()=>{
 const f=fixture({emailFails:true});f.install();try{await processMembershipApplications(f.deps);ok(f.job.email_status==='unknown');await processMembershipApplications(f.deps);ok(f.counts().emails===1&&f.counts().creates===1);}finally{f.restore();}
});
Deno.test('invoice email escapes applicant text and separates payment from approval',()=>{
 const message=membershipApplicationEmail({name:'<script>bad</script>',membershipClass:'Full',year:'2026/27',invoiceNumber:'INV-TEST',amount:99.93,dueDate:'2026-11-27'});
 ok(!message.html.includes('<script>'));ok(message.html.includes('$99.93'));ok(message.text.includes('awaiting approval'));ok(message.text.includes('paying does not approve'));ok(message.html.includes('View application and invoice'));
});

Deno.test('configured item codes preserve prorated amounts, account and GST; existing invoices are reused',async()=>{
 const f=fixture();f.rows.membership_classes[0].xero_item_code='custom-full';
 f.rows.membership_settings[0].xero_membership_item_code='shared-membership';
 f.rows.membership_settings[0].xero_scholarship_item_code='custom-donation';
 f.install();try{
  await processMembershipApplications(f.deps);
  const i=f.invoice(), [fee,donation]=i.LineItems;
  ok(i.LineAmountTypes==='Inclusive');
  ok(fee.ItemCode==='custom-full'&&fee.UnitAmount===94.93&&fee.Quantity===1&&fee.AccountCode==='membership'&&fee.TaxType==='OUTPUT');
  ok(donation.ItemCode==='custom-donation'&&donation.UnitAmount===5&&donation.AccountCode==='scholarship'&&donation.TaxType==='OUTPUT');
  ok(f.ensured.length===2);
  await processMembershipApplications(f.deps);
  ok(f.counts().creates===1&&f.ensured.length===2);
 }finally{f.restore();}
});
Deno.test('changed accounting settings hold new applications before any Xero write or email',async()=>{
 const f=fixture();f.deps.assertMapping=async()=>{throw Error('Accounting review required: membership settings changed');};f.install();try{
  await processMembershipApplications(f.deps);
  ok(f.job.status==='needs_review');ok(f.counts().creates===0&&f.counts().contacts===0&&f.counts().emails===0);
 }finally{f.restore();}
});
Deno.test('existing invoiced applications still refresh without creating or rewriting invoices after settings change',async()=>{
 const f=fixture();f.install();try{
  await processMembershipApplications(f.deps);
  f.deps.assertMapping=async()=>{throw Error('Accounting review required: changed');};
  await processMembershipApplications(f.deps);
  ok(f.counts().creates===1&&f.counts().contacts===1&&f.counts().emails===1&&f.job.status==='invoiced');
 }finally{f.restore();}
});
Deno.test('verified visitor merge preserves its Xero contact before application invoicing',async()=>{
 const f=fixture();const rpc=f.deps.db.rpc;
 f.deps.db.rpc=async(name:string)=>{
  if(name==='merge_verified_portal_guest_history'){f.rows.users[0].xero_contact_id='contact';return {data:{contactCount:1}};}
  return rpc(name);
 };
 f.install();try{await processMembershipApplications(f.deps);ok(f.counts().contacts===0&&f.counts().creates===1&&f.counts().emails===1);}finally{f.restore();}
});
Deno.test('ambiguous visitor identity stops before creating contacts or invoices',async()=>{
 const f=fixture();const rpc=f.deps.db.rpc;
 f.deps.db.rpc=async(name:string)=>name==='merge_verified_portal_guest_history'?{error:{message:'Visitor profile needs staff review'}}:rpc(name);
 f.install();try{await processMembershipApplications(f.deps);ok(f.job.status==='needs_review');ok(f.counts().contacts===0&&f.counts().creates===0&&f.counts().emails===0);}finally{f.restore();}
});
