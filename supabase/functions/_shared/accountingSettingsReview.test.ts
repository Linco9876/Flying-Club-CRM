import {buildAccountingReview,assertReviewRows,reviewState,selectAccountingDraftRows} from './accountingSettingsReview.ts';
const ok=(v:unknown)=>{if(!v)throw Error('assertion failed');};
const fixture=()=>({settings:{revenue_account_code:'280'},membership:{application_invoicing_enabled:true,xero_membership_item_code:'default',xero_scholarship_account_code:'815',scholarship_contribution_available:true},classes:[{id:'full',name:'Full',code:'full',is_active:true,xero_account_code:'210',xero_item_code:'Full Member'},{id:'life',code:'life',is_active:true,is_fee_exempt:true}],types:[{id:'prepaid',name:'Prepaid',xero_account_code:'280',xero_item_code:'Prepaid'}],accounts:[{accountId:'a',code:'210',type:'REVENUE',status:'ACTIVE',taxType:'OUTPUT'},{accountId:'b',code:'280',type:'REVENUE',status:'ACTIVE',taxType:'OUTPUT'},{accountId:'c',code:'815',type:'CURRLIAB',status:'ACTIVE',taxType:'BASEXCLUDED'}],controls:{flight_invoicing_enabled:false}});
const entries=(rows:any[])=>rows.filter(r=>!r.issues.length).map(r=>({purpose:r.key,metadata:{reviewSchema:1,config:r.config}}));
Deno.test('review uses actual overrides, item case and per-account tax; excludes life',()=>{const rows=buildAccountingReview(fixture());const member=rows.find(r=>r.key==='membership:full')!;ok(member.config.accountCode==='210'&&member.config.itemCode==='Full Member'&&member.required);ok(rows.find(r=>r.key==='scholarship')!.config.taxType==='BASEXCLUDED');ok(!rows.some(r=>r.key==='membership:life'));ok(rows.find(r=>r.key==='topup')!.issues.length>0&&!rows.find(r=>r.key==='topup')!.required);});
Deno.test('unrelated flight changes do not hold membership invoices',()=>{const f=fixture();const approved=entries(buildAccountingReview(f));f.types[0].xero_item_code='Changed';const rows=buildAccountingReview(f);assertReviewRows(rows,approved,['membership:full']);ok(reviewState(rows.find(r=>r.key==='flight:prepaid')!,approved)==='Changed since approval');});
Deno.test('account, item, tax and archived-account changes hold relevant invoices',()=>{for(const change of [(f:any)=>f.classes[0].xero_account_code='280',(f:any)=>f.classes[0].xero_item_code='Changed',(f:any)=>f.accounts[0].taxType='EXEMPTOUTPUT',(f:any)=>f.accounts[0].status='ARCHIVED']){const f=fixture();const approved=entries(buildAccountingReview(f));change(f);let held=false;try{assertReviewRows(buildAccountingReview(f),approved,['membership:full']);}catch(e){held=String(e).includes('Accounting review required');}ok(held);}});
Deno.test('legacy or absent approval cannot authorize live settings',()=>{const rows=buildAccountingReview(fixture());for(const approved of [[],[{purpose:'membership:full',metadata:{}}]]){let held=false;try{assertReviewRows(rows,approved,['membership:full']);}catch{held=true;}ok(held);}});
Deno.test('donation changes only hold invoices containing a donation',()=>{const f=fixture();const approved=entries(buildAccountingReview(f));f.membership.xero_scholarship_account_code='210';const rows=buildAccountingReview(f);assertReviewRows(rows,approved,['membership:full']);let held=false;try{assertReviewRows(rows,approved,['membership:full','scholarship']);}catch{held=true;}ok(held);});

Deno.test('configured ground-session rates surface without enabling automatic flight billing', () => {
  const f = fixture();
  const rows = buildAccountingReview({ ...f, types: [
    { ...f.types[0], active: true }, { ...f.types[0], id: 'inactive', active: false },
    { ...f.types[0], id: 'unconfigured', active: true },
  ], groundRates: [{ flight_type_id: 'prepaid' }, { flight_type_id: 'inactive' }] });
  ok(rows.find(row => row.key === 'ground:prepaid')?.required === true);
  for (const key of ['ground:inactive', 'ground:unconfigured', 'flight:prepaid']) {
    ok(rows.find(row => row.key === key)?.required === false);
  }
});

Deno.test('a ground mapping draft keeps unchanged approved settings and includes the selected mapping', () => {
  const f = fixture();
  const before = buildAccountingReview(f);
  const approved = entries(before).filter(entry => entry.purpose === 'flight:prepaid');
  const rows = buildAccountingReview(f);
  const draft = selectAccountingDraftRows(rows, approved, false, 'ground:prepaid');
  ok(draft.some(row => row.key === 'ground:prepaid'));
  ok(draft.some(row => row.key === 'flight:prepaid'));
  ok(!draft.some(row => row.key === 'voucher'));
  rows.find(row => row.key === 'flight:prepaid')!.config.itemCode = 'Different item';
  ok(!selectAccountingDraftRows(rows, approved, false, 'ground:prepaid').some(row => row.key === 'flight:prepaid'));
});

Deno.test('voucher review requires the clearing bank, liability and redemption income', () => {
  const sample = fixture();
  const prepared = {
    ...sample,
    settings: {
      ...sample.settings,
      voucher_account_code: '810',
      voucher_revenue_account_code: '280.1',
      stripe_payment_account_code: 'STRIPEBNK',
    },
    accounts: [
      ...sample.accounts,
      {accountId:'liability',code:'810',type:'CURRLIAB',status:'ACTIVE',taxType:'BASEXCLUDED'},
      {accountId:'instructed',code:'280.1',type:'REVENUE',status:'ACTIVE',taxType:'OUTPUT'},
      {accountId:'stripe',code:'STRIPEBNK',type:'BANK',status:'ACTIVE',taxType:'BASEXCLUDED'},
    ],
  };
  const rows = buildAccountingReview(prepared);
  const voucher = rows.find(row => row.key === 'voucher')!;
  ok(voucher.issues.length === 0);
  ok(voucher.config.saleTaxType === 'NONE' && voucher.config.redemptionTaxType === 'NONE');
  const approved = entries(rows);
  assertReviewRows(rows, approved, ['voucher']);
  prepared.accounts.at(-1)!.type = 'CURRENT';
  ok(reviewState(buildAccountingReview(prepared).find(row => row.key === 'voucher')!, approved) === 'Needs setup');
});
