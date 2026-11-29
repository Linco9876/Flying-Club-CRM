import assert from 'node:assert/strict';
import test from 'node:test';
import { createAsyncReadCache } from './asyncReadCache.ts';

test('concurrent reads and forced refreshes share an in-flight request', async () => {
  const cache=createAsyncReadCache(); let calls=0; let release!:()=>void;
  const loader=async()=>{calls++;await new Promise<void>(resolve=>{release=resolve;});return 42;};
  const first=cache.read('actor:member',loader,60000);
  const second=cache.read('actor:member',loader,60000,true);
  await Promise.resolve();assert.equal(calls,1);release();
  assert.deepEqual(await Promise.all([first,second]),[42,42]);
});
test('expiry, explicit refresh, actor isolation and invalidation are respected', async()=>{
  let now=0,calls=0;const cache=createAsyncReadCache(()=>now);const load=async()=>++calls;
  assert.equal(await cache.read('alice:member',load,60),1);
  assert.equal(await cache.read('alice:member',load,60),1);
  assert.equal(await cache.read('bob:member',load,60),2);
  assert.equal(await cache.read('alice:member',load,60,true),3);
  now=61;assert.equal(await cache.read('alice:member',load,60),4);
  cache.clear();assert.equal(await cache.read('alice:member',load,60),5);
});
test('failed reads are retriable and cannot erase a newer request after invalidation',async()=>{
 const cache=createAsyncReadCache();let reject!:(e:Error)=>void;
 const old=cache.read('key',()=>new Promise((_,r)=>{reject=r;}),60);await Promise.resolve();cache.clear();
 assert.equal(await cache.read('key',async()=>9,60),9);
 reject(new Error('old failed'));await assert.rejects(old);
 assert.equal(await cache.read('key',async()=>10,60),9);
 await assert.rejects(cache.read('failed',async()=>{throw new Error('offline');},60));
 assert.equal(await cache.read('failed',async()=>11,60),11);
});
