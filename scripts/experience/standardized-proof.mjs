// This is a separate, disposable probe context, never a player or a choice.
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {plan,base,browser,openPlayer,demonstrate,witness,checkDemo,protocol,hash,load,save,ids,sha} from './standardized-demo.mjs';
import {readFile} from 'node:fs/promises';
import {get,events} from './native-page.mjs';
import {serveReference} from '../server.mjs';
import {restartProtocol,restartStatus} from './restart.mjs';

export async function verifyFrames(dir,t){for(const [i,f] of t.frames.entries()){
  assert.equal(f.file,`frame-${String(i).padStart(3,'0')}.png`);const b=await readFile(join(dir,f.file));assert.equal(b.toString('hex',0,8),'89504e470d0a1a0a');assert.equal(sha(b),f.sha256);
}}
export function checkDocument(t){
  assert.deepEqual(t.issues,[]);assert.deepEqual(t.navigations,[t.url]);assert.equal(t.last.doc,t.doc);assert.equal(t.last.origin,t.boundary.origin);
  assert.deepEqual(t.boundary.inputs,t.last.inputs.slice(0,t.boundary.inputs.length));assert(t.last.inputs.every(i=>i.trusted===true));
  assert(t.events.every((e,i)=>Number.isInteger(e.sequence)&&(!i||e.sequence>t.events[i-1].sequence)&&e.type!=='scenario_loaded'));
  assert.deepEqual(t.events.slice(0,t.demoEvents.length),t.demoEvents);
}
export async function verifyProof(p){
  const dir=join(base,'preflight',p.id),t=await load(join(dir,'proof.json'));assert.equal(t.kind,'offline-probe-not-a-player');assert.equal(t.planHash,hash(p));
  assert.deepEqual(await load(join(dir,'plan.json')),p);checkDocument(t);checkDemo(p,t);await verifyFrames(dir,t);
  assert.deepEqual(t.restart.before,t.victory);assert.deepEqual(t.restart.events,t.events);assert.equal(t.restart.origin,t.boundary.origin);assert.equal(t.restart.endOrigin,t.last.origin);
  const probeKeys=t.last.inputs.slice(t.boundary.inputs.length);assert.deepEqual(probeKeys.map(k=>[k.type,k.code]),[['keydown','KeyR'],['keyup','KeyR'],['keydown','KeyD'],['keyup','KeyD']]);
  assert.deepEqual(t.restart.inputs,probeKeys.map(k=>({...k,attempt:k.attemptId})));assert.equal(restartStatus(t.restart,p),'supported');return t;
}
export async function makeProof(id){
  const p=await plan(id),dir=join(base,'preflight',id);await mkdir(join(base,'preflight'),{recursive:true});
  try{await mkdir(dir);}catch(e){if(e.code==='EEXIST'){await verifyProof(p);return;}throw e;}
  const t={protocol,id,kind:'offline-probe-not-a-player',planHash:hash(p),frames:[],uid:randomUUID()};await save(join(dir,'plan.json'),p);
  const server=await serveReference(0,p.gameDir);let b,s;
  try{b=await browser();s=await openPlayer(b,server,p);t.browser=b.version();Object.assign(t,{url:s.url,navigations:s.navigations,issues:s.issues});
    await demonstrate(s,p,dir,t);
    const {page}=s;const hold=async(k,ms)=>{await page.keyboard.down(k);try{await page.clock.runFor(ms);}finally{await page.keyboard.up(k);}return get(page);};
    const after=await hold('r',300),moved=await hold('d',150);t.events=await events(page);t.last=await witness(page);
    t.restart={protocol:restartProtocol,id,artifactVersion:p.artifactVersion,key:'r',before:t.victory,after,moved,events:t.events,origin:t.boundary.origin,endOrigin:t.last.origin,navigations:t.navigations.length-1,
      inputs:t.last.inputs.slice(t.boundary.inputs.length).map(k=>({...k,attempt:k.attemptId}))};
    checkDocument(t);assert.equal(restartStatus(t.restart,p),'supported');await save(join(dir,'proof.json'),t);await verifyProof(p);
  }catch(e){await save(join(dir,'diagnostic-'+randomUUID()+'.json'),{message:e.message,partial:t});throw e;}
  finally{await b?.close();await server.close();}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){const id=process.argv[2];assert(ids.includes(id));await makeProof(id);console.log(id,'passed offline');}
