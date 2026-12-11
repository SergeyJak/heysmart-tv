import test from 'node:test';
import assert from 'node:assert/strict';
import {parseFxmlJson} from './fxml.mjs';
const options={baseUrl:'https://portal.example/catalog/',portalOrigins:['https://portal.example'],mediaOrigins:['https://media.example'],imageOrigins:['https://img.example']};
const parse=(channels,extra={})=>parseFxmlJson(JSON.stringify({title:'Catalog',channels,...extra}),options);
test('FXML data-only catalog resolves approved pages and media, preserving title and description',()=>{
  const result=parse([{title:'Films',playlist_url:'films.json',logo_30x30:'https://img.example/cover.jpg'},{title:'Demo',stream_url:'https://media.example/clip.mp4',description:'Public demo',playlist_url:'ignored.json'}],{typeList:'start'});
  assert.equal(result.layout,'tiles');
  assert.deepEqual(result.items,[{title:'Films',description:'',image:'https://img.example/cover.jpg',kind:'page',url:'https://portal.example/catalog/films.json'},{title:'Demo',description:'Public demo',image:null,kind:'video',url:'https://media.example/clip.mp4'}]);
  assert.equal(result.unsupported,0);
});
test('FXML does not execute parser hooks, search, commands, HTML or request overrides',()=>{
  const result=parse([{title:'Hook',playlist_url:'films.json',parser:'arbitrary code'},{title:'Search',playlist_url:'search',search_on:'query'},{title:'Command',playlist_url:'javascript:alert(1)'},{title:'HTML',playlist_url:'films.json',template:'<script>bad</script>'},{title:'Unknown',playlist_url:'https://unapproved.example/'},{title:'Credentials',stream_url:'https://u:p@media.example/a'},{title:'Insecure',stream_url:'http://media.example/a'},{title:'Fragment action',playlist_url:'films.json#POSTx=y'},{title:'Both',stream_url:'https://unknown.example/x',playlist_url:'films.json'}]);
  assert.equal(result.unsupported,9);assert.ok(result.items.every(x=>x.kind==='unsupported'&&!Object.hasOwn(x,'url')));
  assert.equal(parse([{title:'Page',playlist_url:'films.json'}],{all_local:'html'}).items[0].kind,'unsupported');
});
test('FXML validates bounds and document structure',()=>{
  assert.throws(()=>parseFxmlJson('{"channels":null}',options),/Invalid/);
  assert.throws(()=>parseFxmlJson(' '.repeat(512*1024+1),options),/limit/);
  assert.throws(()=>parse(Array.from({length:501},()=>({title:'x',playlist_url:'x'}))),/Too many/);
  assert.throws(()=>parseFxmlJson('{"channels":[]}',{...options,baseUrl:'https://other.example/'}),/Unapproved/);
  assert.equal(parse([null,{title:'  '},{}]).unsupported,3);
});
