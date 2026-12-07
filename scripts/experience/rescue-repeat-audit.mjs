// Read-only verifier. No browser, player/model or network. Never run code read from a receipt.
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {artifactDigest,digest} from '../browser-evaluation.mjs';
import {classes,derive,protocol,read,soakProtocol} from './rescue-repeat.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const dist=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
const START=[-2.55,0,0],EXIT=[4.5,0,-1.56];
const nat=n=>Number.isSafeInteger(n)&&n>=0;
const finished=e=>e.type==='outcome_changed'&&e.data.outcome==='victory'&&e.data.cause==='exit';
const failed=e=>e.type==='outcome_changed'&&e.data.outcome==='failure'&&e.data.cause==='pulse';
const liveStart=s=>s.active&&!s.rescued&&s.outcome==='none'&&dist(s.position,START)<.01;
const atExit=s=>dist(s.position,EXIT)<.42;
const exact=(es,test,label)=>{const hits=es.filter(test);assert.equal(hits.length,1,label);return hits[0];};
export async function checkBuild(gameDir){
  const ref=join(root,'references/line-of-fire');
  const sources={'index.html':join(ref,'index.html'),'game.mjs':join(ref,'game.mjs'),'world.mjs':join(ref,'world.mjs'),
    'p01-style.css':join(root,'references/p01/style.css'),...Object.fromEntries(['three.core.js','three.module.js'].map(n=>['vendor/'+n,join(root,'node_modules/three/build',n)]))};
  const files=(await readdir(gameDir,{recursive:true,withFileTypes:true}));assert.ok(files.every(f=>f.isDirectory()||f.isFile()));
  const names=files.filter(f=>f.isFile()).map(f=>join(f.parentPath,f.name).slice(resolve(gameDir).length+1)).sort();assert.deepEqual(names,Object.keys(sources).sort());
  const manifest=[],sourcePairs=[];let bytes;
  for(const name of names){const before=await readFile(sources[name]),expected=derive(name,before),after=await readFile(join(gameDir,name));assert.ok(after.equals(expected),name+' differs from authorized derivative');
    sourcePairs.push([name,digest(before)]);manifest.push({name,original:digest(before),built:digest(after)});if(name==='world.mjs')bytes=expected;}
  const changed=manifest.filter(f=>f.original!==f.built);assert.deepEqual(changed.map(x=>x.name),['world.mjs']);
  // Import only the transformation of the trusted repository source, NOT gameDir/world.mjs.
  const {createWorld}=await import('data:text/javascript;base64,'+bytes.toString('base64'));
  return {createWorld,artifactVersion:await artifactDigest(gameDir),originalStagedVersion:digest(JSON.stringify(sourcePairs)),referenceVersion:await artifactDigest(ref),manifest};
}

// Inputs were observed at their pre-handler tick, including KeyR, never inferred from the route.
// Replay every actual tick and compare ALL sampled poses and semantic events, not just final states.
export function replayNative(tr,createWorld){
  assert.ok(Array.isArray(tr.inputs)&&tr.inputs.length>0&&Array.isArray(tr.samples)&&tr.samples.length>0);
  const w=createWorld('P06',null),preExit=new Map(),held=new Set();
  for(const stream of [tr.inputs,tr.samples])for(const [i,x] of stream.entries()){
    assert.ok(nat(x.tick)&&nat(x.attemptId)&&Number.isFinite(x.browserMs)&&(!i||x.browserMs>=stream[i-1].browserMs),'nonmonotone browser stream');
    assert.ok(!i||x.attemptId>stream[i-1].attemptId||(x.attemptId===stream[i-1].attemptId&&x.tick>=stream[i-1].tick),'nonmonotone attempt/tick');
  }
  // Bind asynchronous input observations to the neighboring samples on the same browser clock.
  const leq=(x,y)=>x.attemptId<y.attemptId||(x.attemptId===y.attemptId&&x.tick<=y.tick);
  let lo=0,hi=0;for(const k of tr.inputs){while(lo<tr.samples.length&&tr.samples[lo].browserMs<k.browserMs)lo++;hi=Math.max(lo,hi);while(hi<tr.samples.length&&tr.samples[hi].browserMs<=k.browserMs)hi++;
    assert.ok((!lo||leq(tr.samples[lo-1],k))&&(hi===tr.samples.length||leq(k,tr.samples[hi])),'input tick not bounded by actual browser samples');}
  const timeline=[...tr.samples.map(s=>({x:s,key:0})),...tr.inputs.map(k=>({x:k,key:1}))].sort((a,b)=>a.x.attemptId-b.x.attemptId||a.x.tick-b.x.tick||a.key-b.key);
  let ticks=0,st=w.getSnapshot();
  for(const {x,key} of timeline){
    assert.equal(st.attemptId,x.attemptId,'attempt advanced without a matching terminal native R');assert.ok(x.tick>=st.tick&&x.tick-st.tick<5000,'unexpected unsampled tick gap');
    for(let j=st.tick;j<x.tick;j++){assert.equal(st.outcome,'none','tick after terminal');w.step();ticks++;st=w.getSnapshot();if(!st.worker.rescued&&!st.emitter.active&&dist(st.avatar.position,EXIT)<.42&&!preExit.has(st.attemptId))preExit.set(st.attemptId,st.tick);}
    if(!key){assert.deepEqual([x.position,x.active,x.rescued,x.outcome],[st.avatar.position,st.emitter.active,st.worker.rescued,st.outcome],`input-only replay disagrees with observed state, a${x.attemptId} t${x.tick}`);continue;}
    assert.ok(x.trusted===true&&/^Key[WASDER]$/.test(x.code)&&['keydown','keyup'].includes(x.type),'not a trusted gameplay input');
    const down=x.type==='keydown';assert.notEqual(held.has(x.code),down,'duplicate key transition');if(down)held.add(x.code);else held.delete(x.code);
    w.input(x.code,down);st=w.getSnapshot();
  }
  assert.equal(held.size,0,'unfinished key hold');const regenerated=w.getEvents(-1);
  assert.deepEqual(tr.events.map(({observedBrowserMs,observedWallISO,...event})=>event),regenerated,'native game event stream cannot be regenerated from native inputs');
  // Producer records the first sampling point that sees each event, not a guessed event wall time.
  let ptr=0;for(const e of tr.events){while(ptr<tr.samples.length&&(tr.samples[ptr].attemptId<e.attemptId||
    (tr.samples[ptr].attemptId===e.attemptId&&tr.samples[ptr].tick<e.tick)))ptr++;
    const s=tr.samples[ptr];assert.ok(s&&s.browserMs===e.observedBrowserMs&&s.wallISO===e.observedWallISO,'wrong event observation bound');}
  return {preExit,ticks};
}

export function verifyRepeatTrace(r,tr,createWorld){
  assert.equal(r.id,'P06');assert.equal(r.protocol,protocol);assert.equal(tr.protocol,protocol);assert.equal(tr.artifactVersion,r.artifactVersion);
  assert.equal(tr.label,'P06-repeat-real');assert.deepEqual(r.target,[10,10,10]);assert.equal(r.urlPath,'/?task=P06');
  assert.equal(r.clock,'real');assert.equal(tr.clock,'real');assert.equal(r.budgetMs,600000);assert.equal(r.browserPages,1);assert.equal(r.status,'completed');assert.deepEqual(r.issues,[]);
  assert.deepEqual(tr.pageErrors,[]);assert.deepEqual(tr.resourceErrors,[]);assert.equal(tr.navigations.length,1);
  const url=new URL(tr.navigations[0].url);assert.ok(url.hostname==='127.0.0.1'&&url.pathname==='/'&&url.search==='?task=P06'&&!url.hash);
  const ss=tr.samples,es=tr.events,ks=tr.inputs,a=ss[0],z=ss.at(-1);
  assert.ok(a.phase==='normal-entry'&&a.attemptId===0&&liveStart(a)&&z.phase==='end'&&Number.isFinite(a.timeOrigin));assert.equal(r.startedAt,a.wallISO);
  const span=z.browserMs-a.browserMs,wall=Date.parse(z.wallISO)-Date.parse(a.wallISO);assert.equal(r.browserElapsedMs,span);assert.equal(r.wallElapsedMs,wall);
  for(const x of [r.elapsedMs,wall,span])assert.ok(Number.isFinite(x)&&x>=600000,'less than 600000ms of measured time');
  assert.ok(Math.abs(wall-span)<3000&&Math.abs(r.elapsedMs-span)<5000,'host and browser spans disagree');
  assert.ok(ss.every((s,i)=>s.timeOrigin===a.timeOrigin&&Number.isFinite(Date.parse(s.wallISO))&&(!i||(s.browserMs-ss[i-1].browserMs<12000&&Date.parse(s.wallISO)>=Date.parse(ss[i-1].wallISO)))),'discontinuous observation');
  assert.ok(ss.every(s=>Math.abs((Date.parse(s.wallISO)-Date.parse(a.wallISO))-(s.browserMs-a.browserMs))<3000),'sample clock drifts from wall time');
  const {preExit,ticks}=replayNative(tr,createWorld);
  const wins=es.filter(finished),restarts=es.filter(x=>x.type==='attempt_restarted'),losses=es.filter(failed),counts=[0,0,0],rows=[];
  assert.equal(r.rounds.length,wins.length);let id=0,nextInput=0,prevEnd=0;
  for(const [i,win] of wins.entries()){
    const row=r.rounds[i],segment=ss.slice(row.startSample,row.endSample+1),first=segment[0],last=segment.at(-1),attempt=win.attemptId,
      inputs=ks.slice(row.inputStart,row.inputEnd),same=es.filter(x=>x.attemptId===attempt);
    assert.ok(nat(row.startSample)&&nat(row.endSample)&&row.startSample>prevEnd&&row.endSample>row.startSample);prevEnd=row.endSample;
    assert.ok(row.inputStart===nextInput&&nat(row.inputEnd)&&row.inputEnd>row.inputStart);nextInput=row.inputEnd+2;
    assert.ok(row.ordinal===i+1&&first.phase==='round-start'&&liveStart(first)&&first.attemptId===id&&row.attemptId===id);
    assert.ok(inputs.every(k=>k.browserMs>=first.browserMs&&k.browserMs<=last.browserMs));
    assert.ok(last.phase==='won'&&last.attemptId===attempt&&last.tick===win.tick&&last.rescued&&!last.active&&last.outcome==='victory'&&atExit(last));
    const off=exact(same,x=>x.type==='emitter_changed'&&x.data.active===false,'cutoff'),rescued=exact(same,x=>x.type==='rescue_changed'&&x.data.rescued===true,'rescue');
    assert.ok(same.some(x=>x.type==='shot_resolved'&&x.data.hit==='cover'&&x.data.source==='emitter'&&x.tick<off.tick)&&off.sequence<rescued.sequence&&rescued.sequence<win.sequence);
    assert.ok(!same.some(x=>x.type==='shot_resolved'&&x.sequence>off.sequence)&&segment.some(s=>s.attemptId===attempt&&s.tick>=off.tick+90&&!s.active&&!s.rescued));
    const press=(e,code,tick)=>exact(inputs,k=>k.type==='keydown'&&k.code===code&&k.attemptId===e.attemptId&&k.tick===tick,'wrong native '+code);
    for(const e of [off,rescued])press(e,'KeyE',e.tick-1);
    assert.deepEqual(row.finish,{attemptId:attempt,off:off.sequence,rescue:rescued.sequence,win:win.sequence,winTick:win.tick});
    let cls=0;const early=preExit.get(attempt);
    if(attempt===id+1){cls=1;assert.equal(early,undefined);const prev=es.filter(x=>x.attemptId===id),hit=exact(prev,x=>x.type==='shot_resolved'&&x.data.hit==='avatar'&&x.data.source==='emitter','avatar hit'),loss=exact(prev,failed,'pulse failure');
      const reset=exact(same,x=>x.type==='attempt_restarted'&&x.tick===0,'retry reset');assert.ok(hit.tick===loss.tick&&hit.sequence+1===loss.sequence&&loss.sequence+1===reset.sequence);press(loss,'KeyR',loss.tick);
      const restored=exact(segment,s=>s.phase==='reset'&&s.attemptId===attempt&&liveStart(s),'restored state after failure');
      assert.deepEqual(row.hitRetry,{failedAttempt:id,newAttempt:attempt,hit:hit.sequence,restart:reset.sequence,observedWallISO:restored.wallISO});
    }else{assert.equal(attempt,id);assert.equal(row.hitRetry,undefined);
      if(early!==undefined){cls=2;assert.ok(early>off.tick&&early<rescued.tick);assert.ok(segment.some(s=>s.attemptId===attempt&&s.phase==='at-exit-without-worker'&&atExit(s)&&!s.rescued&&!s.active&&s.outcome==='none'&&s.tick>=early&&s.tick<rescued.tick),'missing early-exit denial on won attempt');}}
    assert.equal(row.kind,classes[cls]);assert.equal(row.kind,classes[i%3],'deviation from fixed rotation');counts[cls]++;
    const after=ss[row.endSample+2],before=ss[row.endSample+1],down=ks[row.inputEnd],up=ks[row.inputEnd+1];
    assert.ok(before.phase==='before-victory-R'&&before.outcome==='victory'&&before.attemptId===attempt&&before.tick===win.tick&&after.phase==='after-victory-R'&&after.attemptId===attempt+1&&liveStart(after));
    assert.ok(down.type==='keydown'&&down.code==='KeyR'&&down.attemptId===attempt&&down.tick===win.tick&&up.type==='keyup'&&up.code==='KeyR'&&up.attemptId===attempt+1&&before.browserMs<=down.browserMs&&up.browserMs<=after.browserMs);
    assert.equal(row.restarted,attempt+1);assert.ok(es[win.sequence+1]?.type==='attempt_restarted'&&es[win.sequence+1].attemptId===attempt+1&&es[win.sequence+1].tick===0);
    rows.push({ordinal:i+1,kind:row.kind,attemptId:attempt,cutoff:off.sequence,rescue:rescued.sequence,win:win.sequence,winTick:win.tick,
      ...(cls===1?{hit:row.hitRetry.hit,retry:row.hitRetry.restart}:{}),...(cls===2?{firstEarlyExitTick:early}:{}),postWinRestart:win.sequence+1});id=attempt+1;
  }
  assert.equal(nextInput,ks.length);assert.equal(losses.length,counts[1]);assert.equal(restarts.length,wins.length+losses.length);assert.deepEqual([r.normal,...r.recoveries],counts);
  return {counts,checkedMs:span,elapsedMs:r.elapsedMs,wallMs:wall,restarts:restarts.length,wins:wins.length,losses:losses.length,ticks,rows};
}

export function stabilityPoints(checkedMs,counts){
  assert.ok(Number.isFinite(checkedMs)&&checkedMs>=0&&counts.length===3&&counts.every(nat));const [n,h,e]=counts.map(x=>Math.min(x,10)/10);
  const continuous=10*Math.min(1,checkedMs/600000),delivery=5*n,recovery=2.5*(h+e);return {continuous,delivery,recovery,subtotal:continuous+delivery+recovery,available:20};
}

// Drop-in public interface for score.mjs auditSoak. No hard-coded success count.
export async function auditRepeatSoak(e,dir){
  const file=resolve(dir,'soak-real/result.json'),audit={file,counts:[0,0,0],elapsedMs:null,ok:false,structural:false,checkedMs:0,restarts:0};
  try{
    assert.equal(e.soakProtocol,soakProtocol);const r=await read(file);assert.equal(e.id,'P06');assert.equal(r.id,e.id);assert.equal(r.artifactVersion,e.artifactVersion);
    for(const k of ['gameDir','gatePath','urlPath'])assert.equal(r[k],e[k],k);assert.equal(resolve(e.soakTracePath),join(dirname(file),'trace.json'));audit.elapsedMs=r.elapsedMs;
    const [tr,build]=await Promise.all([read(e.soakTracePath),checkBuild(e.gameDir)]);assert.equal(build.artifactVersion,e.artifactVersion);
    if(e.fileDigests){for(const [k,p] of [['soak-real/result.json',file],['soak-real/trace.json',e.soakTracePath]])assert.equal(digest(await readFile(p)),e.fileDigests[k],k+' sha256');}
    const {counts,elapsedMs,checkedMs,restarts}=verifyRepeatTrace(r,tr,build.createWorld);
    assert.ok(e.soak.clock==='real'&&e.soak.status==='completed'&&e.soak.browserPages===1&&e.soak.elapsedMs===elapsedMs);assert.deepEqual([e.soak.normal,...e.soak.recoveries],counts.map(x=>Math.min(10,x)));
    return {...audit,ok:true,counts,elapsedMs,checkedMs,restarts};
  }catch(err){return {...audit,reason:err.message};}
}
