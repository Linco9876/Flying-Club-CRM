import assert from 'node:assert/strict';
import test from 'node:test';
import { priceFlightChargeSplit, type FlightChargeSplit } from './flightChargeSplit.ts';
const plan: FlightChargeSplit = { basis:'hours', allocations:[{destination:'payment',paymentMethodId:'prepaid',value:1.1},{destination:'maintenance',value:0.3,reason:'Approved maintenance check'}] };
test('1.4 hours retains full value while billing 1.1 and allocating 0.3 internally', () => {
  const result=priceFlightChargeSplit(plan,1.4,420);
  assert.equal(result.memberAmount,330); assert.equal(result.rows[1].amount,90); assert.equal(result.gross,420);
});
test('dollar splits support several payment methods and an internal portion', () => {
  const result=priceFlightChargeSplit({basis:'amount',allocations:[{destination:'payment',paymentMethodId:'prepaid',value:100},{destination:'payment',paymentMethodId:'stripe',value:200},{destination:'bfc_ops',value:120,reason:'Club operation'}]},1.4,420);
  assert.equal(result.memberAmount,300);
});
test('rounding conserves every cent', () => {
  const result=priceFlightChargeSplit({basis:'hours',allocations:[{destination:'payment',paymentMethodId:'prepaid',value:0.1},{destination:'payment',paymentMethodId:'card',value:0.1},{destination:'complimentary',value:0.1,reason:'Credit'}]},0.3,100);
  assert.deepEqual(result.rows.map(r=>r.amount),[33.33,33.33,33.34]);
});
test('rejects mismatched totals, missing reasons, missing methods and invalid numbers', () => {
  assert.throws(()=>priceFlightChargeSplit(plan,1.5,420),/total/);
  assert.throws(()=>priceFlightChargeSplit({...plan,allocations:[plan.allocations[0],{...plan.allocations[1],reason:''}]},1.4,420),/reason/);
  assert.throws(()=>priceFlightChargeSplit({...plan,allocations:[{...plan.allocations[0],paymentMethodId:undefined},plan.allocations[1]]},1.4,420),/payment method/);
  for(const value of [NaN,Infinity,-1,0]) assert.throws(()=>priceFlightChargeSplit({...plan,allocations:[{...plan.allocations[0],value},plan.allocations[1]]},1.4,420));
});
