import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
const frontend=ts.createSourceFile('BookingForm.tsx',readFileSync(new URL('../src/components/Bookings/BookingForm.tsx',import.meta.url),'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
let effect;
function findEffect(n){if(ts.isCallExpression(n)&&n.expression.getText(frontend)==='React.useEffect'&&n.arguments[0]?.getText(frontend).includes('const loadKioskPilots'))effect=n.arguments[0].getText(frontend);ts.forEachChild(n,findEffect);}
findEffect(frontend);assert.ok(effect);
for(const isEdit of [false,true])test(`kiosk ${isEdit?'edit':'create'} loads pilot/student options from its validated session`,async()=>{
 let members=[],error=null,loading=false;const calls=[];
 runInNewContext(ts.transpile(`(${effect})()`),{isOpen:true,isKioskMode:true,isEdit,localStorage:{getItem:()=> 'grant'},setKioskPilots:v=>members=v,setKioskPilotsLoading:v=>loading=v,setKioskPilotsError:v=>error=v,supabase:{functions:{invoke:async(name,input)=>{calls.push([name,input.body.action,input.body.sessionGrant]);return {data:{members:[{id:'craig',name:'Sample Student'},{id:'lincoln',name:'Sample Calendar Owner'}]}};}}}});
 await new Promise(r=>setImmediate(r));
 assert.deepEqual(calls,[['kiosk-access','booking-members','grant']]);assert.equal(members.length,2);assert.equal(error,null);assert.equal(loading,false);
});
const backend=ts.createSourceFile('index.ts',readFileSync(new URL('../supabase/functions/kiosk-access/index.ts',import.meta.url),'utf8'),ts.ScriptTarget.Latest,true);
let branch;
function findBranch(n){if(ts.isIfStatement(n)&&n.expression.getText(backend).includes('action === "validate-session"'))branch=n.thenStatement.getText(backend);ts.forEachChild(n,findBranch);}
findBranch(backend);assert.ok(branch);
async function directory({grant='valid',owner='owner',session=true,token=true,admin=true,count=2}={}){
 const queries=[];
 const adminClient={from(table){const q={table,columns:'',filters:[]};queries.push(q);const builder={select(columns){q.columns=columns;return builder},eq(...args){q.filters.push(args);return builder},is(...args){q.filters.push(args);return builder},gt(...args){q.filters.push(args);return builder},or(...args){q.filters.push(args);return builder},order(){return builder},range(start,end){return Promise.resolve({data:Array.from({length:Math.max(0,Math.min(end+1,count)-start)},(_,i)=>({id:`member-${start+i}`,name:`Member ${start+i}`}))})},maybeSingle:async()=>({data:table==='kiosk_access_sessions'?(session?{id:'session',auth_user_id:owner,access_token_id:'token'}:null):(token?{id:'token'}:null)})};return builder;}};
 const result=await runInNewContext(ts.transpile(`(async()=>${branch})()`),{action:'booking-members',body:{sessionGrant:grant},clean:v=>v,isKioskSessionGrant:v=>v==='valid',requireCaller:async()=>({id:'owner'}),sha256Hex:async()=> 'hashed',activeAdminIdentity:async()=>admin?{id:'owner'}:null,adminClient,req:{},supabaseUrl:'url',anonKey:'key',json:(_req,body,status=200)=>({body,status})});return {result,queries};
}
test('member lookup paginates and requests only booking names and IDs',async()=>{
 const {result,queries}=await directory({count:501});assert.equal(result.status,200);assert.equal(result.body.members.length,501);
 const pages=queries.filter(q=>q.table==='users');assert.equal(pages.length,2);assert.ok(pages.every(q=>q.columns==='id,name'));assert.ok(!pages[0].filters.some(f=>String(f).includes('is_active')));assert.ok(pages[0].filters.some(f=>String(f).includes('guest_placeholder')));
});
test('invalid, expired, revoked and mismatched kiosk sessions cannot list members',async()=>{
 for(const opts of [{grant:'bad'},{session:false},{token:false},{owner:'another-user'},{admin:false}]){
  const {result,queries}=await directory(opts);assert.ok([401,403].includes(result.status));assert.ok(!queries.some(q=>q.table==='users'));
 }
});

let pilotFilter;
function findFilter(n){if(ts.isVariableDeclaration(n)&&n.name.getText(frontend)==='selectablePilots')pilotFilter=n.initializer.getText(frontend);ts.forEachChild(n,findFilter);}
findFilter(frontend);
test('kiosk dropdown includes inactive members and does not truncate at ten',()=>{
 const members=Array.from({length:25},(_,i)=>({id:String(i),name:`Member ${i}`,isActive:i!==20}));
 assert.ok(pilotFilter);
 const evaluate=(isKioskMode,studentId='')=>runInNewContext(ts.transpile(`(${pilotFilter})`),{pilotOptions:members,isKioskMode,formData:{studentId}});
 assert.equal(evaluate(true).length,25);
 assert.ok(evaluate(true).some(member=>member.id==='20'));
 assert.equal(evaluate(false).length,24);
 assert.ok(!evaluate(false).some(member=>member.id==='20'));
 assert.ok(evaluate(false,'20').some(member=>member.id==='20'));
});
