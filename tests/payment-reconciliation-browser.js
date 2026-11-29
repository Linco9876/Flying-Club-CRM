async(page)=>{
 await page.unrouteAll();
 await page.route('https://**',r=>r.abort());
 await page.route('**/src/lib/supabase.ts',r=>r.fulfill({contentType:'application/javascript',body:`
 window.resolutions=[];
 const cases=[{id:'case',kind:'refund',mode:'test',amount_cents:3000,currency:'aud',provider_status:'succeeded',status:'open',object_id:'re_fixture',updated_at:'2026-11-11T00:00:00Z'}];
 export const publicSupabaseUrl='https://example.invalid';export const publicSupabaseKey='test';
 export const supabase={from(table){const q={select:()=>q,eq:()=>q,in:()=>q,order:()=>q,limit:()=>q,then:r=>Promise.resolve({data:table==='payment_reconciliation_cases'?cases:[],error:null}).then(r)};return q;},rpc:async(name,args)=>{window.resolutions.push({name,args});return {error:null};}};
 `}));
 await page.goto('http://127.0.0.1:5187/tests/fixtures/reconciliation-preview.html');
 await page.getByRole('button',{name:'Record reconciliation',exact:true}).click();
 if(await page.getByRole('button',{name:'Save reconciliation'}).isEnabled())throw new Error('Empty reconciliation allowed');
 await page.getByLabel('Xero reference, or why no adjustment is needed').fill('CN-TEST');
 await page.getByLabel('Reconciliation explanation').fill('Refund confirmed; credit note recorded.');
 page.once('dialog',d=>d.dismiss());
 await page.getByRole('button',{name:'Save reconciliation'}).click();
 if(await page.evaluate(()=>window.resolutions.length))throw new Error('Cancelled confirmation wrote data');
 page.once('dialog',d=>d.accept());
 await page.getByRole('button',{name:'Save reconciliation'}).click();
 await page.waitForFunction(()=>window.resolutions.length===1);
 const submitted=await page.evaluate(()=>window.resolutions[0]);
 if(submitted.name!=='resolve_payment_reconciliation'||submitted.args.p_accounting_reference!=='CN-TEST'||!submitted.args.p_expected_updated_at)throw new Error('Missing reconciliation evidence/concurrency token');
 await page.getByRole('dialog').waitFor({state:'hidden'});
}
