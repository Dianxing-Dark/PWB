// Isolated derivation: writes only in the supplemental run, never in the reference or its reports.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdir,readFile} from 'node:fs/promises';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {performance} from 'node:perf_hooks';
import {setTimeout as sleep} from 'node:timers/promises';
import {artifactDigest} from '../browser-evaluation.mjs';
import {serveReference} from '../server.mjs';
import {stage,prepareStaged,browser,session,journey,cycleHit,captures,save} from './rescue.mjs';

const self=fileURLToPath(import.meta.url),repo=resolve(dirname(self),'../..');
export const out=join(repo,'runs/agent-cohort-001/rescue-repeat');
export const protocol='p06-repeat-native-v1';
export const soakProtocol='rescue-repeat-1'; // public reducer discriminator; protocol above identifies raw receipt format
export const read=async p=>JSON.parse(await readFile(p));
export const classes=['standard','pulse-hit-retry','early-exit-recovery'];
const original='down && code === "KeyR" && state.outcome === "failure"';
const replacement='down && code === "KeyR" && (state.outcome === "failure" || (task === "P06" && state.outcome === "victory"))';
export function derive(n,b){if(n!=='world.mjs')return b;const s=b.toString();assert.equal(s.split(original).length,2);return Buffer.from(s.replace(original,replacement));}
export async function build(){
  const gameDir=await stage(out,derive);
  const cfg={id:'P06',artifactVersion:await artifactDigest(gameDir),gameDir,urlPath:'/?task=P06',gatePath:join(out,'gate/P06/report.json'),
    playGoal:'Rescue the worker and reach the exit.',controls:'W/A/S/D move; E interacts; R starts a new attempt after failure or victory.',actorPosition:'avatar.position',interactKeys:['e'],restartKey:'r'};
  return cfg;
}
export async function prepare(){const cfg=await build();await prepareStaged('P06',out,cfg.gameDir);await save(join(out,'config.json'),cfg);return cfg;}
const close=(p,q,r=.01)=>Math.hypot(...p.map((v,i)=>v-q[i]))<r;
export async function soak(){
  const cfg=await build(),dir=join(out,'soak-real');await mkdir(dir); // refuse overwriting any prior session, including pending evidence
  const server=await serveReference(0,cfg.gameDir);let b,t,entry,start,issue=null;
  const rounds=[],issues=[]; const raw={...cfg,protocol,clock:'real',budgetMs:600000,rounds,issues,browserPages:0,status:'running',target:[10,10,10]};
  const progress=async()=>{raw.elapsedMs=Math.floor(performance.now()-start);raw.normal=rounds.filter(r=>r.kind===classes[0]&&r.finish).length;raw.recoveries=classes.slice(1).map(k=>rounds.filter(r=>r.kind===k&&r.finish).length);await save(join(dir,'progress.json'),raw);};
  const heartbeat=async(ms)=>{while(performance.now()-start<ms){await sleep(Math.min(2500,Math.max(1,ms-(performance.now()-start))));await t.sample('same-page-heartbeat');}};
  try{
    b=await browser();t=await session(b,server,true,'P06-repeat-real',690);raw.browserPages=1;entry=await t.sample('normal-entry');start=performance.now();raw.startedAt=entry.wallISO;t.record.artifactVersion=cfg.artifactVersion;t.record.protocol=protocol;
    assert.ok(entry.attemptId===0&&entry.active&&!entry.rescued&&entry.outcome==='none'&&close(entry.position,[-2.55,0,0]));await progress();
    for(let i=0;i<30;i++){
      const kind=classes[i%3];await heartbeat(i*20000);
      const begin=await t.sample('round-start'),r={ordinal:i+1,kind,startSample:t.record.samples.length-1,attemptId:begin.attemptId,inputStart:t.record.inputs.length};rounds.push(r);
      assert.ok(begin.active&&!begin.rescued&&begin.outcome==='none'&&close(begin.position,[-2.55,0,0]));
      if(kind===classes[1])r.hitRetry=await cycleHit(t);
      r.finish=await journey(t,{locked:kind===classes[2]});r.endSample=t.record.samples.length-1;r.inputEnd=t.record.inputs.length;
      await t.sample('before-victory-R');const reset=await t.press('r','after-victory-R');r.restarted=reset.attemptId;
      assert.ok(reset.attemptId===r.finish.attemptId+1&&reset.active&&!reset.rescued&&reset.outcome==='none'&&close(reset.position,[-2.55,0,0]));
      await progress();console.log('round',i+1,kind,'won; host ms',raw.elapsedMs);
    }
  }catch(e){issue=String(e);issues.push({error:issue,wallISO:new Date().toISOString()});console.error(e);}
  try{if(t&&entry){await heartbeat(600150);const last=await t.sample('end');raw.browserElapsedMs=last.browserMs-entry.browserMs;raw.wallElapsedMs=Date.parse(last.wallISO)-Date.parse(entry.wallISO);
    await t.page.screenshot({path:join(dir,'end.png')});assert.equal(t.record.navigations.length,1);assert.ok(t.record.samples.every(s=>s.timeOrigin===entry.timeOrigin));assert.deepEqual(t.record.pageErrors,[]);assert.deepEqual(t.record.resourceErrors,[]);
    assert.ok(t.record.inputs.length&&t.record.inputs.every(k=>k.trusted));assert.ok(raw.browserElapsedMs>=600000&&raw.wallElapsedMs>=600000);
  }}catch(e){issue=String(e);issues.push({error:issue});}finally{
    raw.status=issue?'partial':'completed';if(start)await progress();if(t)await save(join(dir,'trace.json'),t.record);await save(join(dir,'result.json'),raw);await b?.close();await server.close();
  }
  if(issue)throw Error(issue);return {file:join(dir,'result.json'),normal:raw.normal,recoveries:raw.recoveries,elapsedMs:raw.elapsedMs};
}
export async function capture(){const cfg=await prepare(),file=join(out,'capture-index.json');
  // A repeated command must not replace evidence used by an already assembled player/judge packet.
  if(existsSync(file)){const prior=await read(file),index=await read(prior.index);assert.equal(index.artifactVersion,cfg.artifactVersion);assert.deepEqual(index.frames,prior.frames);return {index:prior.index,frames:prior.frames.length};}
  const result=await captures(cfg,out,cfg.artifactVersion);await save(file,result);return {index:result.index,frames:result.frames.length};}
if(process.argv[1]&&resolve(process.argv[1])===self){const fn={prepare,soak,capture}[process.argv[2]];assert.ok(fn,'prepare|soak|capture');console.log(await fn());}
