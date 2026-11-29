async page => {
 await page.unrouteAll();
 await page.route('**/src/context/financialProviderState.ts*',r=>r.fulfill({contentType:'application/javascript',body:`export const useFinancialProviders=()=>({capabilities:{billingActionsEnabled:false,xero:{accountingAvailable:!location.search.includes('disconnected')}},loading:false,error:null,refresh:async()=>{}});`}));
 await page.route('**/src/lib/xeroMemberBalance.ts*',r=>r.fulfill({contentType:'application/javascript',body:`let calls=0;export const fetchUserXeroInvoices=async()=>{calls++;if(location.search.includes('failure')&&calls===1)throw new Error('Connection interrupted');return {connected:true,linked:!location.search.includes('unlinked'),availableCredit:125,creditNoteCredit:15,totalCredit:140,outstandingInvoiceTotal:25,invoices:[]};};`}));
 const url='http://127.0.0.1:5187/tests/fixtures/profile-billing-preview.html';
 await page.goto(url);
 await page.getByText('$125.00',{exact:true}).waitFor();await page.getByText('$15.00',{exact:true}).waitFor();
 await page.getByText('$25.00',{exact:true}).waitFor();
 if(await page.getByRole('button',{name:/Pay|Charge/}).count())throw new Error('Payment exposed');
 await page.goto(url+'?unlinked');
 await page.getByText('Your account isn’t linked to Xero yet. Please contact the club.',{exact:true}).waitFor();
 await page.goto(url+'?disconnected');
 await page.getByText('Xero is currently disconnected.',{exact:true}).waitFor();
 await page.goto(url+'?failure');
 await page.getByText('Unable to load billing',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Retry billing',exact:true}).click();
 await page.getByText('$125.00',{exact:true}).waitFor();
}
