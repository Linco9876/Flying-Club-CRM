import { test } from 'node:test';
import assert from 'node:assert/strict';
import { confirmedMoney, accountCreditSummary } from './balancePresentation.ts';
test('unknown or invalid balances are not zero and incomplete totals stay incomplete',()=>{
 for(const value of [null,undefined,NaN,Infinity,'10'])assert.equal(confirmedMoney(value),null);
 assert.equal(confirmedMoney(0),0);
 assert.deepEqual(accountCreditSummary([{xeroLinked:true,balance:100},{xeroLinked:true,balance:null},{xeroLinked:false,balance:null}]),{knownTotal:100,missing:1,complete:false});
 assert.deepEqual(accountCreditSummary([{xeroLinked:true,balance:0.1},{xeroLinked:true,balance:0.2}]),{knownTotal:0.3,missing:0,complete:true});
});
