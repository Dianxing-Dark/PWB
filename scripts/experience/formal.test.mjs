import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readdir,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {receiptClient,reasonFor} from './formal.mjs';
import {crossingWindow} from './plate-motion.mjs';
import {cutoffWindow} from './rescue-motion.mjs';

test('physical motion selection binds actual movement, a key hold, registered images and one frozen attempt',()=>{
  const f=Array.from({length:6},(_,i)=>({kind:'motion',caseId:'finish',series:'gate-traverse',attemptId:0,file:`${i}.png`,sha256:String(i).repeat(64),tick:20+i*4}));
  const e={id:'P01',artifactVersion:'frozen',frames:f};
  const r={caseId:'finish',kind:'standard',verified:true,winningAttempt:0,events:[{type:'door_state_changed',attemptId:0,tick:19,data:{passable:true}}],
    crossing:f.map((v,i)=>({tick:v.tick,position:[i*.2,0,0]})),inputs:[{type:'keydown',code:'KeyD',tick:20,trusted:true,attemptId:0},{type:'keyup',code:'KeyD',tick:40,trusted:true,attemptId:0}]};
  const tr={...e,rounds:[r]},route={gatePlane:{axis:0,direction:1,position:.55},maxStep:.06};assert.equal(crossingWindow(e,tr,route).length,6);
  for(const change of [t=>t.artifactVersion='different',t=>t.rounds[0].winningAttempt=1,t=>t.rounds[0].inputs[0].trusted=false,
    t=>t.rounds[0].events=[],t=>t.frames.forEach(f=>f.sha256='bad'),t=>t.rounds[0].crossing.forEach(s=>s.position=[0,0,0])]){
    const mutated=structuredClone(tr);change(mutated);assert.deepEqual(crossingWindow(e,mutated,route),[]);
  }
});

test('resume uses exact request in the same trial only; corruption, missing receipt and a failed request are not grades',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'pwb-receipt-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const stats={fresh:0,reused:0};let n=0;const send=async()=>({requestId:`reply-${++n}`,content:{level:null}});
  const client=receiptClient(dir,'left',send,stats),q={name:'test',parts:['original']};const a=await client(q);
  assert.deepEqual(await client(q),a);const file=join(dir,(await readdir(dir))[0]);
  assert.notEqual((await receiptClient(dir,'reversed',send,stats)(q)).requestId,a.requestId);
  assert.notEqual((await client({...q,parts:['new']})).requestId,a.requestId);assert.deepEqual(stats,{fresh:3,reused:1});
  const old=JSON.parse(await readFile(file));old.answer.content.level=4;await writeFile(file,JSON.stringify(old));await assert.rejects(client(q),/invalid cached/);
  await assert.rejects(receiptClient(dir,'fail',async()=>{throw Error('timeout');},stats)(q),/timeout/);
  await assert.rejects(receiptClient(dir,'fail',async()=>({}),stats)(q),/no request ID/);assert.equal((await readdir(dir)).length,3);
});

test('missing witness, provider outage, calibration, measured zero and sample exclusion are distinct',()=>{
  const r={id:'decisions-control',scorer:'multimodal-judge'},ready={ready:true},d={cohort:{complete:true,samples:[{won:false}]}};
  assert.equal(reasonFor(r,d,{ready:false}),'no-evidence');assert.equal(reasonFor(r,d,ready,null,'provider-error'),'provider-error');
  assert.equal(reasonFor({...r,note:'calibration missing'},d,ready,{}),'calibration');assert.equal(reasonFor({...r,fraction:0},d,ready,{}),'measured');
  const opt={scorer:'script-from-player-trace'};assert.equal(reasonFor(opt,d),'no-milestone');d.cohort.samples=[{won:true,eligible:true}];assert.equal(reasonFor(opt,d),'sample-threshold');
  d.cohort.samples=[{won:true,capability:'unsupported'}];assert.equal(reasonFor(opt,d),'no-replay');
});

test('cutoff clip straddles actual E and motion, with a separately verified full quiet period',()=>{
  const samples=[103,106,109,112,115,119].map((tick,i)=>({phase:`sample-${i}`,tick,attemptId:0,timeOrigin:1,browserMs:tick*17,active:i<4,position:[Math.min(i,3)*.1,0,0]}));
  const frames=samples.map((s,i)=>({...s,file:`${i}.png`,sha256:String(i).repeat(64),kind:'motion',caseId:'finish_rescue',series:'normal-cutoff-and-following-period'}));
  const e={id:'P06',artifactVersion:'v',frames},key=(type,code,tick)=>({type,code,tick,attemptId:0,trusted:true});
  const t={clock:'controlled',label:'finish_rescue',navigations:[{}],pageErrors:[],resourceErrors:[],result:{verified:true,attemptId:0,off:1},frames,
    samples:[...samples,{...samples.at(-1),tick:204}],events:[{tick:90,sequence:0,attemptId:0,type:'shot_resolved',data:{hit:'cover',source:'emitter'}},
      {tick:114,sequence:1,attemptId:0,type:'emitter_changed',data:{active:false}}],inputs:[key('keydown','KeyD',100),key('keyup','KeyD',112),key('keydown','KeyE',113)]};
  assert.deepEqual(cutoffWindow(e,e,t).samples.map(s=>s.tick),[103,106,109,112,115,119]);
  for(const change of [v=>v.samples.pop(),v=>v.inputs.pop(),v=>v.inputs[0].trusted=false,v=>v.frames[2].attemptId++,v=>v.events.push({...v.events[0],tick:180}),v=>v.samples.at(-1).timeOrigin++]){
    const bad=structuredClone(t);change(bad);assert.throws(()=>cutoffWindow(e,e,bad));}
});

test('a follow-up may reuse exact receipts and redraw only its one registered item',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'pwb-old-')),next=await mkdtemp(join(tmpdir(),'pwb-new-'));t.after(async()=>{for(const d of [dir,next])await rm(d,{recursive:true,force:true});});
  const stats={fresh:0,reused:0},old={scope:'old',ids:['a'],dir,allowNew:'motion_quality'},q={name:'art_coherence',parts:['same']};
  await receiptClient(dir,'old',async()=>({requestId:'a'}),stats)(q);
  const current=receiptClient(next,'new',async()=>({requestId:'b'}),stats,old);assert.equal((await current(q)).requestId,'a');
  await assert.rejects(current({...q,parts:['changed']}),/non-target/);assert.equal((await current({name:'motion_quality',parts:['changed']})).requestId,'b');
  assert.deepEqual(stats,{fresh:2,reused:1});
});
