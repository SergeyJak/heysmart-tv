import {test} from 'node:test';
import assert from 'node:assert/strict';
import {auditCoverage} from './tools/audit-epg.mjs';
test('audit counts actual channels, current descriptions and reasons for missing EPG',()=>{
  const now=1000;
  const playlist='#EXTM3U\n'+[
    ['A','a'],['B','b'],['C','c'],['D','d'],['E',''],['F','a']
  ].map(([name,id],i)=>'#EXTINF:-1 group-title="Кино" tvg-id="'+id+'",'+name+'\nhttps://tv.example/'+i).join('\n')+
  '\n#EXTINF:-1,External\nhttps://else.example/secret';
  const p={start:0,stop:2000,title:'Film'};
  const guide={a:[p,{...p,description:'Detailed'}],b:[p],c:[{...p,start:2000,stop:3000}]};
  const result=auditCoverage(playlist,guide,'https://tv.example',now);
  assert.equal(result.channels,6);
  assert.equal(result.current,3);
  assert.equal(result.described,2);
  assert.equal(result.noId,1);
  assert.equal(result.noIndex,1);
  assert.equal(result.noCurrent,1);
  assert.equal(result.noDescription,1);
  assert.equal(result.epgPct,50);
  assert.equal(result.descriptionPct,66.7);
  assert.equal(result.groups[0].channels,6);
  assert.equal(result.examples.noCurrent[0].channel,'C');
  assert.doesNotMatch(JSON.stringify(result),/https:\/\/|External|secret/);
});
