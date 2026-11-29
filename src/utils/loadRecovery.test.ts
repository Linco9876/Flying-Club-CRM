import assert from 'node:assert/strict';
import test from 'node:test';
import { claimAutomaticReload, createRetryingReadFetch, isModuleLoadError, retryModuleImport } from './loadRecovery.ts';

test('deployment guard survives reload, blocks the same build and rapid successive builds', () => {
  const data = new Map<string,string>();
  const storage = { getItem: (key:string) => data.get(key) || null, setItem:(key:string,value:string)=>{data.set(key,value);} };
  assert.equal(claimAutomaticReload(storage,'build-a',1000),true);
  assert.equal(claimAutomaticReload(storage,'build-a',999999),false);
  assert.equal(claimAutomaticReload(storage,'build-b',1001),false);
  assert.equal(claimAutomaticReload(storage,'build-b',601001),true);
  assert.equal(claimAutomaticReload({getItem:()=>null,setItem:()=>{throw Error('blocked storage')}},'build-c'),false);
  assert.equal(claimAutomaticReload({getItem:()=>'{broken',setItem:()=>{}},'build-c'),false);
});

test('only download failures retry, with a maximum of three import attempts', async () => {
  let attempts=0;
  assert.equal(await retryModuleImport(async()=>{if(++attempts<3)throw Error('Failed to fetch dynamically imported module');return 'loaded';},async()=>{}),'loaded');
  assert.equal(attempts,3);
  attempts=0;
  await assert.rejects(retryModuleImport(async()=>{attempts++;throw Error('Loading chunk 12 failed');},async()=>{}));
  assert.equal(attempts,3);
  attempts=0;
  await assert.rejects(retryModuleImport(async()=>{attempts++;throw Error('Cannot read properties of undefined');},async()=>{}));
  assert.equal(attempts,1);
  assert.equal(isModuleLoadError(Error('Importing a module script failed.')),true);
});

test('transient GET retries succeed and never retry writes, auth, functions, or permission failures', async () => {
  let attempts=0;
  const read=createRetryingReadFetch(async()=>++attempts===1?new Response('busy',{status:503}):new Response('ok'));
  assert.equal(await (await read('https://example.com/rest/v1/users')).text(),'ok');
  assert.equal(attempts,2);
  for(const [path,method,status] of [['/rest/v1/users','POST',503],['/rest/v1/users','PATCH',503],['/rest/v1/users','DELETE',503],['/functions/v1/payment','POST',503],['/auth/v1/token','POST',503],['/rest/v1/users','GET',403],['/rest/v1/rpc/test','GET',503]]){
    let count=0;
    const request=createRetryingReadFetch(async()=>{count++;return new Response('failed',{status:Number(status)});});
    await request('https://example.com'+path,{method:String(method)});
    assert.equal(count,1,`${method} ${path}`);
  }
});

test('network errors are bounded; aborts and longer Retry-After cooldowns are respected', async () => {
  let count=0;
  const request=createRetryingReadFetch(async()=>{count++;throw new TypeError('Failed to fetch');});
  await assert.rejects(request('https://example.com/rest/v1/users'));assert.equal(count,3);
  count=0;
  const limited=createRetryingReadFetch(async()=>{count++;return new Response('wait',{status:429,headers:{'retry-after':'300'}});});
  await limited('https://example.com/rest/v1/users');assert.equal(count,1);
  count=0;
  const controller=new AbortController();controller.abort();
  await assert.rejects(request('https://example.com/rest/v1/users',{signal:controller.signal}));assert.equal(count,1);
});
