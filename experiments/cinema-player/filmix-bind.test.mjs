import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,stat,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {bindExistingDevice,bindingChallenge,saveSession,createBindingFlow,isAvailableCatalog} from './filmix-bind.mjs';
import {readFxmlXml} from './fxml-xml.mjs';

const device='02:00:00:00:00:01';
const response=xml=>({xml,doc:readFxmlXml(xml)});
const challenge=response('<channels><channel><title>Добавьте устройство</title><description><![CDATA[<h3>Новое устройство</h3> Код устройства: <p><i>AB12</i></p> Введите его на странице https://filmix.lat/consoles]]></description><playlist_url>http://fork.filmix.dev/fork/token-refresh/placeholder</playlist_url></channel></channels>');
const active=response('<channels><channel><title>Каталог</title><playlist_url>https://fork.filmix.dev/fork/catalog/placeholder</playlist_url></channel></channels>');

test('explicit confirmation refreshes the same existing device exactly once',async()=>{
  const requests=[],saved=[];
  const result=await bindExistingDevice({device,request:async(link,id)=>{requests.push([link,id]);return requests.length===1?challenge:active;},confirm:async code=>{assert.equal(code,'AB12');return true;},save:async xml=>saved.push(xml)});
  assert.equal(result,'activated');assert.equal(requests.length,2);
  assert.ok(requests.every(x=>x[1]===device));assert.equal(new URL(requests[1][0]).protocol,'https:');
  assert.equal(new URL(requests[1][0]).searchParams.get('box_mac'),device);
  assert.deepEqual(saved,[active.xml]);
});
test('cancellation, unfinished binding and 429 never replace the saved session',async()=>{
  let calls=0,saves=0;
  const args={device,request:async()=>{calls++;return challenge;},confirm:async()=>false,save:async()=>saves++};
  assert.equal(await bindExistingDevice(args),'cancelled');assert.equal(calls,1);
  await assert.rejects(bindExistingDevice({...args,confirm:async()=>true}),/not confirmed/);
  assert.equal(calls,3);
  await assert.rejects(bindExistingDevice({...args,request:async()=>{throw Object.assign(new Error('limited'),{status:429});}}),e=>e.status===429);
  assert.equal(saves,0);
});
test('already active session needs no new registration',async()=>{
  let saved;
  assert.equal(await bindExistingDevice({device,request:async()=>active,confirm:async()=>{throw Error('must not ask');},save:async xml=>saved=xml}),'already-active');
  assert.equal(saved,active.xml);
});
test('binding rejects external links and unexpected endpoint',()=>{
  for(const link of ['https://other.example/fork/token-refresh/placeholder','https://fork.filmix.dev/fork/other']){
    assert.throws(()=>bindingChallenge({channels:[{title:'Добавьте устройство',description:'Код устройства: AB12',playlist_url:link}]},device));
  }
});
test('saved session is replaced atomically with private permissions',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'filmix-bind-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  await saveSession(dir,active.xml);await saveSession(dir,'new');
  const file=join(dir,'session.xml');assert.equal(await readFile(file,'utf8'),'new');
  if(process.platform!=='win32')assert.equal((await stat(file)).mode&0o777,0o600);
});

test('browser binding returns only display code, retains device and never auto-polls',async()=>{
  let t=1000;const calls=[],saved=[];
  const flow=createBindingFlow({device,now:()=>t,request:async(link,id)=>{calls.push([link,id]);return calls.length===1?challenge:active;},save:async xml=>saved.push(xml)});
  const first=await flow.begin();
  assert.equal(first.state,'challenge');assert.equal(first.code,'AB12');assert.ok(!JSON.stringify(first).includes('token-refresh'));
  assert.deepEqual(await flow.begin(),first);assert.equal(calls.length,1);assert.equal(saved.length,0);
  assert.deepEqual(await flow.confirm(),{state:'active'});assert.equal(calls.length,2);
  assert.ok(calls.every(x=>x[1]===device));assert.deepEqual(saved,[active.xml]);
  await assert.rejects(flow.confirm(),e=>e.status===409);assert.equal(calls.length,2);
});
test('expired or cancelled browser challenge cannot refresh device session',async()=>{
  let t=1000,calls=0;
  const flow=createBindingFlow({device,now:()=>t,request:async()=>{calls++;return challenge;},save:async()=>{throw Error('must not save');}});
  await flow.begin();t+=600001;await assert.rejects(flow.confirm(),e=>e.status===409);assert.equal(calls,1);
  await flow.begin();await flow.cancel();await assert.rejects(flow.confirm(),e=>e.status===409);assert.equal(calls,2);
});

test('direct root catalog from a previously bound device leaves the saved session unchanged',async()=>{
  const root=response('<channels>'+['Поиск','Фильмы','Сериалы','Мой профиль'].map((title,i)=>'<channel><title>'+title+'</title><playlist_url>https://fork.filmix.dev/fork/section/'+i+'</playlist_url></channel>').join('')+'</channels>');
  let calls=0;
  const args={device,request:async()=>{calls++;return root;},save:async()=>assert.fail('must preserve current session'),confirm:async()=>assert.fail('must not request a new code')};
  assert.equal(await bindExistingDevice(args),'catalog-available');
  const flow=createBindingFlow(args);
  assert.deepEqual(await flow.begin(),{state:'catalog-available'});
  await assert.rejects(flow.confirm(),e=>e.status===409);
  assert.equal(calls,2);
  assert.equal(isAvailableCatalog(root.doc,device),true);
  assert.equal(isAvailableCatalog(challenge.doc,device),false);
  assert.equal(isAvailableCatalog({...root.doc,channels:root.doc.channels.map(c=>c.title==='Мой профиль'?{...c,playlist_url:'https://other.example/fork/profile'}:c)},device),false);
});
