import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
import {organisationDocumentCode,organisationDocumentFileError} from '../src/utils/membershipDocumentRules.ts';
const source=ts.createSourceFile('OrganisationDocumentsSettings.tsx',readFileSync(new URL('../src/components/Settings/OrganisationDocumentsSettings.tsx',import.meta.url),'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
let publish;
function visit(node){if(ts.isVariableDeclaration(node)&&node.name.getText(source)==='publish')publish=node.initializer.getText(source);ts.forEachChild(node,visit);}
visit(source);assert.ok(publish);
async function run(overrides={}){
 const calls=[],errors=[];
 const draft={replacesDocumentId:null,code:'m',title:'Membership Schedule',version:'1',effectiveDate:'2026-11-20',acknowledgementRequired:false,notes:'',file:{name:'schedule.pdf',type:'application/pdf',size:100},...overrides};
 const handler=runInNewContext(ts.transpile(`(${publish})`),{draft,organisationDocumentCode,organisationDocumentFileError,crypto:{randomUUID:()=> 'test-upload'},setBusy:()=>{},setDraft:()=>{},fileInputRef:{current:null},refetch:async()=>{},console:{error:()=>{}},toast:{error:message=>errors.push(message),success:()=>{}},supabase:{storage:{from:()=>({upload:async(path)=>{calls.push({type:'upload',path});return{error:null};},remove:async()=>({error:null})})},rpc:async(name,args)=>{calls.push({type:'publish',name,args});return{error:null};}}});
 await handler({preventDefault:()=>{}});
 return {calls,errors};
}
test('typed Membership Schedule ignores the stale first-letter code and publishes the completed title',async()=>{
 const r=await run();assert.deepEqual(r.errors,[]);
 assert.equal(r.calls[0].path,'membership_schedule/test-upload-schedule.pdf');
 assert.equal(r.calls[1].args.p_code,'membership_schedule');assert.equal(r.calls[1].args.p_title,'Membership Schedule');
});
test('changing a new document title before saving uses the final title',async()=>{
 const r=await run({code:'old_title',title:'  Membership Fees 2027  '});assert.deepEqual(r.errors,[]);
 assert.equal(r.calls[1].args.p_code,'membership_fees_2027');assert.equal(r.calls[1].args.p_title,'Membership Fees 2027');
});
test('updated versions preserve the existing document code and history association',async()=>{
 const r=await run({replacesDocumentId:'previous-version',code:'membership_schedule',title:'New Membership Fees'});
 assert.deepEqual(r.errors,[]);assert.equal(r.calls[1].args.p_code,'membership_schedule');assert.equal(r.calls[1].args.p_replaces_document_id,'previous-version');
});
test('blank or unusable titles are rejected before uploading files',async()=>{
 for(const title of ['   ','---']){const r=await run({title});assert.equal(r.errors.length,1);assert.equal(r.calls.length,0);}
});
