import {assertEquals,assertRejects} from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {readXeroPages} from './xeroPagedRead.ts';
Deno.test('bulk read follows pages rather than making requests for each member',async()=>{
 const calls:number[]=[];
 const rows=await readXeroPages(async page=>{calls.push(page);return page===1?[1,2]:[3];},2);
 assertEquals(calls,[1,2]);assertEquals(rows,[1,2,3]);
});
Deno.test('bulk read never exposes incomplete balances on limits or failed later pages',async()=>{
 await assertRejects(()=>readXeroPages(async()=>[1,2],2,2),Error,'No partial balances');
 await assertRejects(()=>readXeroPages(async page=>{if(page===2)throw new Error('Xero busy');return [1,2];},2),Error,'Xero busy');
 assertEquals(await readXeroPages(async()=>[]),[]);
});
