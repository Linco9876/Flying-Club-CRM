async (page) => {
 const modules={
 'lib/prepaidLedger.ts':`export const fetchUserPrepaidLedgerBalance=async()=>({verifiedBalance:50,xeroConnected:true});`,
 'hooks/useFlightLogs.ts':`export const useFlightLogs=()=>({createFlightLog:async data=>{window.savedLog=data;return {data:{id:'saved'},error:null}},updateFlightLog:async()=>({error:null}),checkTachOverlap:async()=>({overlaps:[],error:null})});`,
 'hooks/useFlightLogSettings.ts':`const settings=[];export const useFlightLogSettings=()=>({effectiveSettings:settings,error:null});`,
 'hooks/useAircraft.ts':`const aircraft=[{id:'aircraft',registration:'24-TEST',totalHours:100,make:'Test',model:'Aircraft'}];export const useAircraft=()=>({aircraft});`,
 'hooks/useUsers.ts':`const users=[{id:'student',name:'Test student'},{id:'instructor',name:'Test instructor'}];export const useUsers=()=>({users});`,
 'hooks/useBillingSettings.ts':`const flightTypes=[{id:'type',name:'Pre-Paid',active:true},{id:'payg',name:'PAYG',active:true}];const paymentMethods=[{id:'prepaid',name:'Pilot Account',systemKey:'pilot_account',active:true},{id:'stripe',name:'Stripe',systemKey:'stripe_card',active:true},{id:'cash',name:'Cash',active:true}];export const useBillingSettings=()=>({flightTypes,paymentMethods,loading:false,error:null});`,
 'hooks/useAircraftRates.ts':`const rates=[{flightTypeId:'type',chargeType:'tach',soloRate:300,dualRate:300,defaultPaymentMethodId:'prepaid'},{flightTypeId:'payg',chargeType:'tach',soloRate:350,dualRate:350,defaultPaymentMethodId:'cash'}];export const useAircraftRates=()=>({rates});`,
 'context/AuthContext.tsx':`export const useAuth=()=>({user:{id:'kiosk',role:'kiosk',roles:['kiosk']}});`,
 'context/financialProviderState.ts':`const capabilities={billingActionsEnabled:false,flightInvoicingEnabled:true,flightPrepaidAllocationEnabled:true,financeEnabled:true,mode:'combined',stripe:{connected:false,paymentsAvailable:false},xero:{connected:true,accountingAvailable:true},combined:{paymentReconciliationAvailable:false}};const offline={financeEnabled:false,mode:'disconnected',stripe:{connected:false,paymentsAvailable:false},xero:{connected:false,accountingAvailable:false},combined:{paymentReconciliationAvailable:false}};export const useFinancialProviders=()=>({capabilities:window.financialOffline?offline:capabilities,loading:false,error:null});`,
 'components/Billing/StripeTestModeBanner.tsx':`export const StripeTestModeBanner=()=>null;`,
 'components/Bookings/BookingHistoryButton.tsx':`export const BookingHistoryButton=()=>null;`,
 'lib/supabase.ts':`export const publicSupabaseUrl='https://example.invalid';export const publicSupabaseKey='test';export const supabase={from(){const q={select:()=>q,eq:()=>q,neq:()=>q,order:()=>q,limit:()=>q,maybeSingle:async()=>({data:null,error:null}),single:async()=>({data:null,error:null}),then:r=>Promise.resolve({data:[],error:null}).then(r)};return q;},functions:{invoke:async()=>{throw new Error('Unexpected external payment request')} }};`
 };
 await page.route('**/src/**',route=>{
  const path=new URL(route.request().url()).pathname.split('/src/')[1];
  return modules[path]?route.fulfill({contentType:'application/javascript',body:modules[path]}):route.continue();
 });
 await page.route('https://**',route=>route.abort());
 await page.setViewportSize({width:1024,height:900});
 await page.goto('http://127.0.0.1:4173/tests/fixtures/payment-preview.html');
 await page.getByRole('spinbutton').nth(1).fill('101.4');

 await page.getByRole('button',{name:'Log Flight',exact:true}).click();
 await page.getByText('Not enough prepaid funds',{exact:true}).waitFor();
 if(await page.getByRole('button',{name:/Email.*top-up link/}).count())throw new Error('Stripe action leaked into scoped billing');
 await page.getByRole('button',{name:'Change whole flight to PAYG',exact:true}).click();
 await page.getByText('Use my available prepaid credit',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Log Flight',exact:true}).click();
 await page.waitForFunction(()=>window.savedLog?.flight_billing_choice==='payg_credit');
 const payg=await page.evaluate(()=>window.savedLog);
 if(payg.flight_type_id!=='payg' || payg.flight_duration!==1.4)throw new Error('PAYG choice or hours lost');
 await page.getByRole('checkbox',{name:/Use my available prepaid credit/}).uncheck();
 await page.getByRole('button',{name:'Log Flight',exact:true}).click();
 await page.waitForFunction(()=>window.savedLog?.flight_billing_choice==='payg_no_credit');
 await page.reload();await page.getByRole('spinbutton').nth(1).fill('101.4');
 await page.getByRole('button',{name:'Log Flight',exact:true}).click();
 await page.getByText('Not enough prepaid funds',{exact:true}).waitFor();
 await page.setViewportSize({width:390,height:844});
 await page.getByRole('button',{name:'I have topped up — awaiting verification',exact:true}).click();
 if(await page.evaluate(()=>Boolean(window.savedLog)))throw new Error('Empty top-up declaration accepted');
 await page.getByLabel('Top-up amount paid',{exact:true}).fill('1000');
 await page.getByLabel('Top-up payment date',{exact:true}).fill('2026-11-18');
 await page.getByLabel('Top-up receipt or reference',{exact:true}).fill('Tyro receipt 123');
 await page.getByRole('button',{name:'I have topped up — awaiting verification',exact:true}).click();
 await page.waitForFunction(()=>window.savedLog?.flight_billing_choice==='pending_topup');
 const declaration=await page.evaluate(()=>window.savedLog.declared_topup);
 if(declaration.amount!==1000 || declaration.method!=='Tyro EFTPOS')throw new Error('Top-up declaration missing');
 return {paygWithCredit:true,paygWithoutCredit:true,offlineTopup:declaration,stripeHidden:true,mobileOverflow:await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)};
}
