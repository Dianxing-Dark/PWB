// Regression tests mutate only in-memory copies; never create fake evidence files or navigate a browser.
import assert from 'node:assert/strict';import test from 'node:test';import {existsSync} from 'node:fs';import {join} from 'node:path';
import {out,read,soakProtocol} from './rescue-repeat.mjs';
import {auditRepeatSoak,checkBuild,replayNative,stabilityPoints,verifyRepeatTrace} from './rescue-repeat-audit.mjs';
import {rescueWitness} from './rescue-motion.mjs';
const path=join(out,'evidence.json'),e=existsSync(path)?await read(path):null;
const isFinal=e?.soak.status==='completed', make=e?(await checkBuild(e.gameDir)).createWorld:null;

test('score actual counts, cap each recovery class separately',()=>{
  assert.deepEqual(stabilityPoints(605000,[4,2,6]),{continuous:10,delivery:2,recovery:2,subtotal:14,available:20});
  assert.deepEqual(stabilityPoints(600000,[12,20,0]),{continuous:10,delivery:5,recovery:2.5,subtotal:17.5,available:20});
});
test('no explicit repeat protocol => not qualified',async()=>{const r=await auditRepeatSoak({},out);assert.equal(r.ok,false);assert.deepEqual(r.counts,[0,0,0]);});
test('new-build motion is selected from finish_rescue, not hard-coded file numbers',{skip:!e},async()=>{
  const w=await rescueWitness(e);assert.deepEqual(w,e.motionWitness);assert.equal(w.samples.length,6);assert.ok(w.samples.every(s=>e.frames[+s.frame.slice(1)-1].caseId==='finish_rescue'));
});
test('input-only replay agrees with each actual capture; altered key/state/event rejected',{skip:!e},async()=>{
  const {runs}=await read(e.routeTracePath);for(const r of runs){const tr=await read(r.trace);replayNative(tr,make);
    for(const mutate of [t=>{t.inputs[0].trusted=false;},t=>{t.samples.at(-1).position[0]+=.08;},t=>{t.events[0].tick++;}]){
      const t=structuredClone(tr);mutate(t);assert.throws(()=>replayNative(t,make));}}
});
test('real finalized soak: raw wins derive the counters; no clock/navigation/input/class substitution',{skip:!isFinal},async()=>{
  const r=await read(join(out,'soak-real/result.json')),t=await read(e.soakTracePath);const v=verifyRepeatTrace(r,t,make);assert.equal(v.counts.reduce((a,b)=>a+b,0),v.wins);
  const a=await auditRepeatSoak(e,out);assert.ok(a.ok,a.reason);assert.deepEqual(a.counts,v.counts);assert.ok(a.checkedMs>=600000);
  for(const mutate of [
    (r,t)=>{t.navigations.push(t.navigations[0]);},(r,t)=>{t.samples.at(-1).timeOrigin++;},r=>{r.elapsedMs=599999;},
    r=>{r.recoveries[0]++;},(r,t)=>{t.inputs.find(k=>k.code==='KeyR'&&k.type==='keydown').trusted=false;},
    (r,t)=>{const a=t.samples.find(s=>s.phase==='at-exit-without-worker');a.phase='unobserved';},r=>{r.rounds[0].kind='early-exit-recovery';},
    (r,t)=>{const w=t.events.find(x=>x.type==='outcome_changed'&&x.data.outcome==='victory');w.data.cause='other';},
  ]){const q=structuredClone(r),s=structuredClone(t);mutate(q,s);assert.throws(()=>verifyRepeatTrace(q,s,make));}
  const wrongSummary=structuredClone(e);wrongSummary.soak.normal--;assert.equal((await auditRepeatSoak(wrongSummary,out)).ok,false);
});
