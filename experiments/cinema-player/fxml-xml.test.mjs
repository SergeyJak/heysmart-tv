import test from 'node:test';
import assert from 'node:assert/strict';
import {parseFxmlXml,readFxmlXml} from './fxml-xml.mjs';
const options={baseUrl:'https://portal.example/',portalOrigins:['https://portal.example'],mediaOrigins:['https://media.example']};
const parse=x=>parseFxmlXml(x,options);
test('observed legacy portal structure normalizes into a navigation item',()=>{
  const result=parse("<?xml version='1.0' encoding='UTF-8'?><channels><channel><title>Вход &amp; меню</title><playlist_url>/entry?a=1&amp;b=2</playlist_url><description><![CDATA[Текст <b>только как данные</b>]]></description></channel></channels>");
  assert.deepEqual(result.items,[{title:'Вход & меню',description:'Текст <b>только как данные</b>',image:null,kind:'page',url:'https://portal.example/entry?a=1&b=2'}]);
});
test('legacy stream and unsupported instructions use the same policy as JSON',()=>{
  const result=parse('<channels><channel><title>&#x410;&#1041;</title><stream_url>https://media.example/demo.mp4</stream_url></channel><channel><title>Other</title><playlist_url>/entry</playlist_url><parser>ignored</parser></channel></channels>');
  assert.equal(result.items[0].title,'АБ');assert.equal(result.items[0].kind,'video');assert.equal(result.items[1].kind,'unsupported');
});
test('rejects DTD, external entities, malformed XML and non-flat markup',()=>{
  for(const x of ['<!DOCTYPE channels [<!ENTITY x SYSTEM "file:///etc/passwd">]><channels/>','<channels><channel><title>&x;</title></channel></channels>','<channels><channel><title><b>x</b></title></channel></channels>','<channels><channel><title>x</title><title>y</title></channel></channels>','<channels><channel></channels>','<channels a="1"/>','<channels/><channels/>','<channels><channel><title>&#0;</title></channel></channels>'])assert.throws(()=>parse(x),/Unsupported/);
  assert.throws(()=>parse(' '.repeat(512*1024+1)),/limit/);
});

test('observed Filmix marker error remains a non-playable item, never an insecure request',()=>{
  const raw=`<?xml version="1.0" encoding="UTF-8" ?>
<channels><channel><title>Ошибочный запрос</title><playlist_url><![CDATA[http://fork.filmix.dev/fork/]]></playlist_url><description><![CDATA[<h3>Ошибочный запрос</h3> Ваш запрос не содержит маркер Форк-плеера и не может быть обработан через этот интерфейс.]]></description></channel></channels>`;
  const result=parseFxmlXml(raw,{baseUrl:'https://fork.filmix.dev/',portalOrigins:['https://fork.filmix.dev']});
  assert.equal(result.items.length,1);assert.equal(result.items[0].kind,'unsupported');assert.equal(result.items[0].title,'Ошибочный запрос');assert.equal(Object.hasOwn(result.items[0],'url'),false);
});

test('provider mode repairs bare ampersands only in flat text, preserves CDATA and rejects markup',()=>{
  const raw='<channels><channel><title>A & B &amp; C</title><description><![CDATA[raw &amp; & text]]></description><playlist_url>/fork/demo?a=1&b=2</playlist_url></channel></channels>';
  assert.throws(()=>readFxmlXml(raw),/Unsupported/);
  const options={repairBareAmpersands:true};
  const doc=readFxmlXml(raw,options);
  assert.equal(doc.channels[0].title,'A & B & C');
  assert.equal(doc.channels[0].description,'raw &amp; & text');
  assert.equal(doc.channels[0].playlist_url,'/fork/demo?a=1&b=2');
  for(const x of ['<!DOCTYPE channels [<!ENTITY x SYSTEM "file:///etc/passwd">]><channels/>','<channels><channel><title><b>A & B</b></title></channel></channels>','<channels><channel><title>&#0;</title></channel></channels>'])assert.throws(()=>readFxmlXml(x,options),/Unsupported/);
});
