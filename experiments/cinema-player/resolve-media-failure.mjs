import {homedir} from 'node:os';
import {join} from 'node:path';
import {createProviderCooldown} from './provider-cooldown.mjs';

const [flag,value,...extra]=process.argv.slice(2);
let resolution;
if(!extra.length&&flag==='--confirmed-non-429'&&value===undefined){
  resolution={confirmedNonLimit:true};
}else if(!extra.length&&flag==='--until'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value??'')){
  const blockedUntil=Date.parse(value);
  if(Number.isFinite(blockedUntil)&&new Date(blockedUntil).toISOString().replace('.000Z','Z')===value)resolution={blockedUntil};
}
if(!resolution){
  console.error('Use --until YYYY-MM-DDTHH:MM:SSZ from a verified Retry-After, or --confirmed-non-429 only for a verified different response.');
  process.exitCode=2;
}else{
  try{
    await createProviderCooldown(join(homedir(),'.config','heysmart-cinema-lab')).resolveMediaFailure(resolution);
    console.log('Media response recorded locally. Existing deadlines were not shortened. No provider request sent.');
  }catch{
    console.error('Could not record media status. Leave the existing pause in place.');
    process.exitCode=1;
  }
}
