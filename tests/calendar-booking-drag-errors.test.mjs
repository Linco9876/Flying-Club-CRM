import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
const source=ts.createSourceFile('Calendar.tsx',readFileSync(new URL('../src/components/Calendar/Calendar.tsx',import.meta.url),'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
let callback;
function visit(n){if(ts.isVariableDeclaration(n)&&n.name.getText(source)==='applyBookingInteractionUpdate')callback=n.initializer.arguments[0].getText(source);ts.forEachChild(n,visit);}
visit(source);assert.ok(callback);
for(const error of [new Error('Instructor is unavailable during that time'),{message:'Pilot licence/medical: accepted medical missing'},{}])test(`failed drag preserves rejection: ${error.message||'fallback'}`,async()=>{
 const messages=[];let state={};
 const apply=runInNewContext(ts.transpile(`(${callback})`),{Error,onUpdateBooking:async()=>{throw error},setOptimisticBookingUpdates:f=>state=f(state),setWasMovingBooking:()=>{},setTimeout:()=>{},console:{error:()=>{}},toast:{error:m=>messages.push(m)}});
 apply({id:'ian-booking'},{aircraftId:'destination'},'move');
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(messages,[error.message||'Failed to move booking']);assert.deepEqual(Object.keys(state),[]);
});
