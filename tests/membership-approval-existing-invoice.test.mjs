import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
const source=ts.createSourceFile('useMembership.ts',readFileSync(new URL('../src/hooks/useMembership.ts',import.meta.url),'utf8'),ts.ScriptTarget.Latest,true);
let callback;
function visit(node){if(ts.isVariableDeclaration(node)&&node.name.getText(source)==='decideApplication')callback=node.initializer.getText(source);ts.forEachChild(node,visit);}
visit(source);assert.ok(callback);
function harness({linked=true,refreshFails=false,connected=true,checking=false}={}){
 const calls=[];
 const q={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:linked?{invoice_id:'existing-invoice'}:null,error:null})};
 const decide=runInNewContext(ts.transpile(`(${callback})`),{
  financialProviders:{xero:{accountingAvailable:connected,postingAvailable:true}},
  applications:[{id:'application',userId:'member'}],
  runAction:async(_key,fn)=>fn(),console,toast:()=>{},
  getSupabaseFunctionErrorMessage:async()=> 'Invoice refresh failed',
  supabase:{from:()=>q,rpc:async(name)=>{calls.push(name);return{data:'membership',error:null};},functions:{invoke:async(name,args)=>{calls.push(`${name}:${args.body.action}`);return name==='member-xero-balance'?{data:{connected:true,checking},error:refreshFails?{}:null}:{data:{},error:null};}}},
 });
 return {decide,calls};
}
test('approval refreshes existing invoice then approves without issuing another invoice even if posting is enabled',async()=>{
 const h=harness();await h.decide('application','approve');
 assert.deepEqual(h.calls,['member-xero-balance:application-invoice-status','decide_membership_application','send-membership-welcome-email:send-for-user']);
});
test('failed or in-progress invoice verification does not approve or send emails',async()=>{
 for(const opts of [{refreshFails:true},{checking:true}]){const h=harness(opts);await assert.rejects(h.decide('application','approve'));assert.equal(h.calls.length,1);}
});
test('application without an invoice leaves invoicing to the existing application worker',async()=>{
 const h=harness({linked:false});await h.decide('application','approve');
 assert.deepEqual(h.calls,['decide_membership_application','send-membership-welcome-email:send-for-user']);
});
test('rejection performs no invoice read, creation or welcome email',async()=>{
 const h=harness();await h.decide('application','reject','reason');assert.deepEqual(h.calls,['decide_membership_application']);
});
test('disconnected Xero approval uses the stored invoice association without creating invoices',async()=>{
 const h=harness({connected:false});await h.decide('application','approve');assert.deepEqual(h.calls,['decide_membership_application','send-membership-welcome-email:send-for-user']);
});
