#!/usr/bin/env node
// Read-only audit of the actual channel catalog and current EPG index.
// Never emit source URLs, profile access codes, tokens or filesystem paths.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {parseM3u,currentProgram} from '../server.mjs';

export function auditCoverage(playlist, guide, origin, now=Date.now(), limit=30) {
  const channels=parseM3u(playlist).filter(c=>new URL(c.url).origin===origin).slice(0,5000);
  const totals={channels:0,current:0,described:0,noId:0,noIndex:0,noCurrent:0,noDescription:0};
  const groups=new Map(), missing=[];
  const cleanName=value=>String(value||'').replace(/https?:\/\/[^\s]+/gi,'[URL]').replace(/[\x00-\x1f\x7f]/g,' ').slice(0,160);
  for(const c of channels){
    if(!groups.has(c.group))groups.set(c.group,{channels:0,current:0,described:0,noId:0,noIndex:0,noCurrent:0,noDescription:0});
    const g=groups.get(c.group);
    totals.channels++;g.channels++;
    const p=currentProgram(guide,c.tvgId,now);
    let reason;
    if(!c.tvgId)reason='noId';
    else if(!Object.hasOwn(guide,c.tvgId)||!Array.isArray(guide[c.tvgId])||!guide[c.tvgId].length)reason='noIndex';
    else if(!p)reason='noCurrent';
    else{
      totals.current++;g.current++;
      if(typeof p.description==='string'&&p.description.replace(/[{}]/g,'').replace(/\s+/g,' ').trim()){totals.described++;g.described++;}
      else reason='noDescription';
    }
    if(reason){
      totals[reason]++;g[reason]++;
      missing.push({group:cleanName(c.group),channel:cleanName(c.name),reason});
    }
  }
  const percent=(a,b)=>b?Math.round(1000*a/b)/10:0;
  const summary=x=>({...x,epgPct:percent(x.current,x.channels),descriptionPct:percent(x.described,x.current)});
  const reasons=['noId','noIndex','noCurrent','noDescription'];
  return {at:new Date(now).toISOString(),...summary(totals),
    groups:[...groups].map(([group,counts])=>({group:cleanName(group),...summary(counts)})),
    examples:Object.fromEntries(reasons.map(reason=>[reason,missing.filter(c=>c.reason===reason).slice(0,limit)]))};
}

async function main(){
  const path=process.argv[2],origin=new URL(process.argv[3]||'https://tv.heysmart.lv').origin;
  if(!path)throw new Error('Usage: node tools/audit-epg.mjs <profiles.json> [gateway origin]');
  const profiles=JSON.parse(await readFile(path,'utf8'));
  if(!Array.isArray(profiles))throw new Error('Invalid profiles');
  const now=Date.now();let failed=false;
  for(let i=0;i<profiles.length;i++){
    try{
      const profile=profiles[i];
      const playlist=await readFile(profile.playlist,'utf8');
      const guide=profile.epgIndex?JSON.parse(await readFile(profile.epgIndex,'utf8')):{};
      if(!guide||typeof guide!=='object'||Array.isArray(guide))throw new Error('Invalid index');
      console.log(JSON.stringify({profile:i+1,...auditCoverage(playlist,guide,origin,now)},null,2));
    }catch(error){failed=true;console.error(JSON.stringify({profile:i+1,error:'Cannot read playlist or EPG index',type:error.name}));}
  }
  if(failed)process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  main().catch(()=>{console.error('Unable to audit EPG; check profile configuration and file permissions.');process.exitCode=1;});
}
