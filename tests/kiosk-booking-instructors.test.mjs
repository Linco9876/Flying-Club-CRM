import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = ts.createSourceFile('BookingForm.tsx', readFileSync(new URL('../src/components/Bookings/BookingForm.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let callback, dependencies;
function visit(node) {
  if (ts.isCallExpression(node) && node.expression.getText(source) === 'React.useEffect' && node.arguments[0]?.getText(source).includes('const loadPublicInstructors')) {
    callback=node.arguments[0].getText(source);
    dependencies=node.arguments[1].getText(source);
  }
  ts.forEachChild(node,visit);
}
visit(source);
assert.ok(callback);
const code=ts.transpile(`(${callback})()`);
const directory=[{id:'lincoln',name:'Sample Calendar Owner',email:''},{id:'tim',name:'Sample Instructor One',email:''},{id:'matthew',name:'Sample Instructor Two',email:''},{id:'linda',name:'Sample Instructor Three',email:''}];
async function run(overrides={}) {
  const calls=[];let selected=[];
  const cleanup=runInNewContext(code,{
    isOpen:true,isLimitedCalendarUser:false,isKioskMode:true,isEdit:false,...overrides,
    setPublicInstructors: rows=>{selected=rows;},
    supabase:{rpc:async name=>{calls.push(name);return {data:directory,error:null};},from:()=>{throw Error('Full member lookup must not be needed');}},console,
  });
  await new Promise(resolve=>setImmediate(resolve));
  return {calls,selected,cleanup};
}
for (const isEdit of [false,true]) test(`kiosk ${isEdit?'edit':'new'} booking loads all instructors despite owner-only user visibility`,async()=>{
  const result=await run({isEdit});
  assert.deepEqual(result.calls,['list_calendar_instructors']);
  assert.deepEqual(Array.from(result.selected,row=>row.id),directory.map(row=>row.id));
});
test('closed forms do not fetch and member accounts keep the directory fallback',async()=>{
  assert.deepEqual((await run({isOpen:false})).calls,[]);
  assert.deepEqual((await run({isKioskMode:false,isLimitedCalendarUser:true})).calls,['list_calendar_instructors']);
  assert.match(dependencies,/isKioskMode/);
});
