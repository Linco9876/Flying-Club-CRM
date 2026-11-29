async(page)=>{
 await page.unrouteAll();await page.route('https://**',r=>r.abort());
 await page.route('**/src/context/AuthContext.tsx',r=>r.fulfill({contentType:'application/javascript',body:`export const useAuth=()=>({user:{id:'member-1',name:'Test Member',roles:['admin']}});`}));
 await page.route('**/src/context/financialProviderState.ts',r=>r.fulfill({contentType:'application/javascript',body:`export const useFinancialProviders=()=>({capabilities:{mode:'combined',financeEnabled:true,billingActionsEnabled:false,stripe:{connected:true,paymentsAvailable:false,status:'connected',mode:'test'},xero:{connected:true,accountingAvailable:true,postingAvailable:false,status:'connected',connectionMode:'inventory_only'},combined:{paymentReconciliationAvailable:false}},refresh:async()=>{},loading:false});`}));
 await page.route('**/src/lib/supabase.ts',r=>r.fulfill({contentType:'application/javascript',body:`window.calls=[];export const publicSupabaseUrl='https://example.invalid';export const publicSupabaseKey='test';export const supabase={auth:{getSession:async()=>({data:{session:{user:{id:'member-1'}}}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},from(){const q={select:()=>q,eq:()=>q,order:()=>q,range:async()=>({data:[{id:'member-1',name:'Test Member',email:'member@example.test'}]})};return q;},functions:{invoke:async(name,{body})=>{window.calls.push(body);if(body.action==='invoices'&&window.calls.filter(c=>c.action==='invoices').length===1)return {data:{error:'Xero is busy. Please retry in about 1 seconds.'}};return {data:body.action==='search-contacts'?{contacts:[{contactId:'contact-1',name:'Test Xero Contact',email:'member@example.test'}]}:body.action==='link-contact'?{linked:true}:{connected:true,linked:true,name:'Test Member',xeroContactId:'contact-1',availableCredit:1500,outstandingInvoiceTotal:28,netBalance:1472,invoices:[{invoiceId:'invoice-1',invoiceNumber:'INV-TEST',reference:'Membership',date:'2026-11-01',dueDate:'2026-11-15',status:'AUTHORISED',total:28,amountDue:28}]}};}},rpc:async(name,args)=>{window.calls.push({name,args});return {error:null};}};`}));
 await page.goto('http://127.0.0.1:5187/tests/fixtures/readonly-billing-preview.html');
 if(await page.evaluate(()=>window.calls.some(c=>c.action==='invoices')))throw new Error('Loaded a member before selection');
 await page.getByLabel('Member',{exact:true}).selectOption('member-1');
 await page.getByText('INV-TEST',{exact:false}).waitFor();
 if(await page.getByRole('button',{name:/Pay now|Apply available credit|Top up|Refund/}).count())throw new Error('Payment controls exposed');
 await page.getByLabel('Xero contact name or email').fill('Test');await page.getByRole('button',{name:'Search',exact:true}).click();
 await page.getByRole('button',{name:'Choose contact'}).click();await page.getByRole('alertdialog').waitFor();
 if(await page.evaluate(()=>window.calls.some(c=>c.action==='link-contact')))throw new Error('Linked without confirmation');
 await page.getByRole('button',{name:'Confirm link'}).click();await page.waitForFunction(()=>window.calls.some(c=>c.action==='link-contact'));
 await page.getByRole('button',{name:'Enable billing actions…'}).click();
 if(await page.getByRole('button',{name:'Confirm enable'}).isEnabled())throw new Error('Can enable without typed confirmation');
 await page.getByLabel('Type ENABLE BILLING ACTIONS').fill('ENABLE BILLING ACTIONS');
 if(!await page.getByRole('button',{name:'Confirm enable'}).isEnabled())throw new Error('Valid confirmation cannot enable');
 await page.getByRole('button',{name:'Cancel',exact:true}).click();
 if(await page.evaluate(()=>window.calls.some(c=>c.name==='set_billing_actions_enabled')))throw new Error('Cancel enabled billing');
 console.log('Read-only invoice/credit display, contact linking confirmation, and billing opt-in checks passed');
}
