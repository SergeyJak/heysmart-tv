import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createProviderCooldown,retryAfterSeconds} from './provider-cooldown.mjs';
import {buildPreviewItem} from './filmix-preview.mjs';

async function temp(t){
  const dir=await mkdtemp(join(tmpdir(),'cinema-cooldown-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
}
test('first preview 429 terminates the scan and preserves Retry-After',async()=>{
  const doc={channels:['720p','FullHD (1080)','480p'].map((title,i)=>({title,stream_url:'https://example.com/v'+i+'.mp4'}))};
  const calls=[];
  await assert.rejects(buildPreviewItem(doc,'film',async(_doc,title)=>{
    calls.push(title);
    return {status:429,retryAfter:36000};
  }),error=>error.status===429&&error.retryAfter===36000);
  assert.deepEqual(calls,['720p']);
});

test('one saved rate limit is respected by separate clients, legacy state and a fresh instance',async t=>{
  const dir=await temp(t);let now=1000,calls=0;
  const a=createProviderCooldown(dir,{now:()=>now}),b=createProviderCooldown(dir,{now:()=>now});
  await assert.rejects(a.run(async()=>{calls++;throw Object.assign(Error('limited'),{status:429,retryAfter:36000});}),{status:429,retryAfter:36000});
  for(const client of [a,b,createProviderCooldown(dir,{now:()=>now})]){
    await assert.rejects(client.run(async()=>{calls++;}),{status:429,retryAfter:36000});
  }
  assert.equal(calls,1);
  assert.deepEqual(JSON.parse(await readFile(join(dir,'cooldown.json'),'utf8')),{blockedUntil:36001000});
  now=36000999;
  await assert.rejects(b.run(async()=>{calls++;}),{status:429,retryAfter:1});
  now++;
  await b.run(async()=>{calls++;});
  assert.equal(calls,2);
});

test('another process cannot start while a provider request is in flight',async t=>{
  const dir=await temp(t);
  const a=createProviderCooldown(dir),b=createProviderCooldown(dir);
  let stop,start;const ready=new Promise(r=>{start=r;});
  const first=a.run(()=>new Promise(r=>{stop=r;start();}));
  await ready;
  try {await assert.rejects(b.run(()=>assert.fail('second provider call')),{status:409});}
  finally{stop();}
  await first;
  assert.equal(await b.run(()=>42),42);
});

test('unknown native failure does not expire or turn into a fake 429',async t=>{
  const dir=await temp(t);let now=1000;
  const a=createProviderCooldown(dir,{now:()=>now});
  await a.recordMediaFailure();
  for(const advance of [0,30_000,3_600_000,36_000_000]){
    now=1000+advance;
    await assert.rejects(createProviderCooldown(dir,{now:()=>now}).run(()=>assert.fail('upstream call')),
      e=>e.status===503&&e.reviewRequired===true&&e.retryAfter===undefined);
  }
  const deadline=now+3600000;
  await a.resolveMediaFailure({blockedUntil:deadline});
  await assert.rejects(a.run(()=>assert.fail('too early')),{status:429,retryAfter:3600});
  now=deadline;
  assert.equal(await a.run(()=>42),42);
});

test('valid HTTP date and numeric Retry-After are rounded up and never shortened',()=>{
  const now=Date.parse('2026-12-11T12:00:00Z');
  assert.equal(retryAfterSeconds('36000',now),36000);
  assert.equal(retryAfterSeconds('Fri, 11 Dec 2026 22:00:00 GMT',now+1),36000);
  assert.equal(retryAfterSeconds('0',now),1);
  assert.equal(retryAfterSeconds('garbage',now),3600);
  assert.equal(retryAfterSeconds('9'.repeat(400),now),Number.MAX_SAFE_INTEGER);
});

test('invalid saved cooldown fails closed',async t=>{
  const dir=await temp(t);
  await writeFile(join(dir,'cooldown.json'),'broken');
  await assert.rejects(createProviderCooldown(dir).run(()=>assert.fail('upstream call')));
});

test('a browser report and verified non-429 classification never shorten a confirmed provider deadline',async t=>{
  const dir=await temp(t);let now=1000;
  const provider=createProviderCooldown(dir,{now:()=>now});
  await assert.rejects(provider.run(async()=>{throw Object.assign(Error('limited'),{status:429,retryAfter:36000});}),{status:429,retryAfter:36000});
  await provider.recordMediaFailure();
  await provider.resolveMediaFailure({confirmedNonLimit:true});
  now+=30000;
  await assert.rejects(provider.run(()=>assert.fail('upstream call')),{status:429,retryAfter:35970});
});
