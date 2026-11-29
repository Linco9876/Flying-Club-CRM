async (page) => {
 const modules={
 'hooks/useFlightLogs.ts':`export const useFlightLogs=()=>({createFlightLog:async data=>{window.savedLog=data;return {data:{id:'saved'},error:null}},updateFlightLog:async()=>({error:null}),checkTachOverlap:async()=>({overlaps:[],error:null})});`,
 'hooks/useFlightLogSettings.ts':`const settings=[];export const useFlightLogSettings=()=>({effectiveSettings:settings,error:null});`,
 'hooks/useAircraft.ts':`const aircraft=[{id:'aircraft',registration:'24-TEST',totalHours:100,make:'Test',model:'Aircraft'}];export const useAircraft=()=>({aircraft});`,
 'hooks/useUsers.ts':`const users=[{id:'student',name:'Test student'},{id:'instructor',name:'Test instructor'}];export const useUsers=()=>({users});`,
 'hooks/useBillingSettings.ts':`const flightTypes=[{id:'type',name:'Training',active:true}];const paymentMethods=[{id:'prepaid',name:'Pilot Account',systemKey:'pilot_account',active:true},{id:'stripe',name:'Stripe',systemKey:'stripe_card',active:true},{id:'cash',name:'Cash',active:true}];export const useBillingSettings=()=>({flightTypes,paymentMethods,loading:false,error:null});`,
 'hooks/useAircraftRates.ts':`const rates=[{flightTypeId:'type',chargeType:'tach',soloRate:300,dualRate:300,defaultPaymentMethodId:'cash'}];export const useAircraftRates=()=>({rates});`,
 'context/AuthContext.tsx':`export const useAuth=()=>({user:{id:'kiosk',role:'kiosk',roles:['kiosk']}});`,
 'context/financialProviderState.ts':`const capabilities={billingActionsEnabled:true,financeEnabled:true,mode:'combined',stripe:{connected:true,paymentsAvailable:true},xero:{connected:true,accountingAvailable:true},combined:{paymentReconciliationAvailable:false}};const offline={financeEnabled:false,mode:'disconnected',stripe:{connected:false,paymentsAvailable:false},xero:{connected:false,accountingAvailable:false},combined:{paymentReconciliationAvailable:false}};export const useFinancialProviders=()=>({capabilities:window.financialOffline?offline:capabilities,loading:false,error:null});`,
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
 await page.goto('http://127.0.0.1:5187/tests/fixtures/payment-preview.html');
 await page.getByRole('spinbutton').nth(1).fill('101.4');
 await page.getByRole('button',{name:'Split charges',exact:true}).click();
 await page.getByRole('spinbutton',{name:'Hours',exact:true}).nth(0).fill('1.1');
 await page.getByRole('spinbutton',{name:'Hours',exact:true}).nth(1).fill('0.3');
 await page.getByRole('combobox',{name:'Charge to',exact:true}).nth(1).selectOption('maintenance');
 await page.getByRole('button',{name:'Log Flight',exact:true}).click();
 if(await page.evaluate(()=>Boolean(window.savedLog)))throw new Error('Missing reason was accepted');
 await page.getByLabel('Reason',{exact:true}).fill('Maintenance check');
 await page.getByText('Member charge $330.00',{exact:false}).waitFor();
 await page.getByRole('button',{name:'Log Flight',exact:true}).click();
 await page.waitForFunction(()=>Boolean(window.savedLog));
 let saved=await page.evaluate(()=>window.savedLog);
 if(saved.flight_duration!==1.4 || saved.dual_time!==1.4 || saved.charge_split?.allocations[0].value!==1.1 || saved.charge_split?.allocations[1].destination!=='maintenance')throw new Error('Submitted flight lost its split or training time: '+JSON.stringify(saved));
 await page.getByRole('combobox',{name:'Split by',exact:true}).selectOption('amount');
 await page.getByLabel('Amount ($)',{exact:true}).nth(0).fill('100');
 await page.getByLabel('Amount ($)',{exact:true}).nth(1).fill('120');
 await page.getByRole('button',{name:'Add allocation'}).click();
 await page.getByRole('combobox',{name:'Charge to',exact:true}).nth(2).selectOption('stripe');
 await page.getByLabel('Amount ($)',{exact:true}).nth(2).fill('200');
 await page.getByRole('button',{name:'Log Flight',exact:true}).click();
 await page.waitForFunction(()=>window.savedLog?.charge_split?.basis==='amount');
 saved=await page.evaluate(()=>window.savedLog);
 if(saved.charge_split.allocations.length!==3)throw new Error('Three-way split lost');
 await page.setViewportSize({width:390,height:844});
 if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth))throw new Error('Mobile horizontal overflow');
 await page.getByRole('button',{name:'Simulate disconnect'}).click();
 await page.getByRole('button',{name:'Remove split charges',exact:true}).waitFor({state:'hidden'});
 await page.getByRole('button',{name:'Log Flight',exact:true}).click();
 await page.waitForFunction(()=>window.savedLog && !window.savedLog.charge_split);
 console.log('PASS: full kiosk flight-log form validates reasons and submits hours and three-way dollar splits with complete training time.');
}
