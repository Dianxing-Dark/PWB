import test from 'node:test';
import assert from 'node:assert/strict';
import {decisionWindows,selectWindows,strategyMetrics} from './segments.mjs';
import {stimuli,verdict,validateCalibration} from './calibrate-choice.mjs';
import {createHash} from 'node:crypto';
import {restartStatus,restartProtocol} from './restart.mjs';

const state=(tick,x=0,active=true)=>({attemptId:0,tick,outcome:'none',avatar:{position:[x,0,0],supportSurface:'lower'},box:{position:[1,0,0]},plates:{A:{active},B:{active:false}},door:{unlocked:false,passable:false},dualActiveSinceTick:null});
function trace(run,fall){
  const entry=state(2,0,false),ready=state(62),end=state(122,1);
  if(fall){end.avatar.supportSurface=null;end.outcome='failure';}
  const cmd=(key,before,after)=>({phase:'first',key,ms:1000,before,after});
  const actions=[cmd('w',entry,ready),cmd(fall?'s':'d',ready,end)];
  const frames=[entry,ready,end].map((s,i)=>({attempt:0,tick:s.tick,outcome:s.outcome,file:run+i,phase:i===2?'end':'first'}));
  return {id:'P01',kind:'natural',run,reached:false,events:[],actions,frames,turns:actions.map((a,i)=>({phase:'first',file:frames[i].file,decision:{reason:'移动',actions:[{key:a.key,ms:a.ms}]}}))};
}
test('no first wins or distinctive opening required; compare two observed later decisions on similar state only',()=>{
  const windows=[...decisionWindows(trace('one',true)),...decisionWindows(trace('two',false))];
  for(const k of ['choice','pacing'])assert.deepEqual(selectWindows('P01',windows,k).map(w=>w.start),[62,62]);
  const far=structuredClone(windows);far.at(-1).begin.avatar.position[0]=10;assert.deepEqual(selectWindows('P01',far,'choice'),[]);
  const broken=trace('one',true);broken.frames.at(-1).attempt=1;assert.equal(decisionWindows(broken).length,1);
  broken.frames.at(-1).attempt=0;broken.frames.at(-1).phase='optional';assert.equal(decisionWindows(broken).length,1);
  broken.error='model failed';assert.deepEqual(decisionWindows(broken),[]);
});
test('transient B contact followed by release within one command is not a held door or a missed observation',()=>{
  const t=trace('one',false),a=t.actions[1],es=[true,false].map((active,i)=>({type:'contact_changed',attemptId:0,tick:a.before.tick+1+i,sequence:i,data:{objectId:'B',active}}));
  const metrics=strategyMetrics('P02',[a],es);assert.equal(metrics.踩到B,1);assert.equal(metrics.中断双板,1);assert.equal(metrics.门放行,0);
  assert.equal(strategyMetrics('P02',[a],es.map(e=>({...e,attemptId:1}))).踩到B,0);
});
test('a cover hit, cutoff, quiet cycle and rescue are separate events',()=>{
  const s=(tick,active,rescued=false)=>({...state(tick),emitter:{active},worker:{rescued}});
  const es=[{type:'shot_resolved',tick:90,attemptId:0,data:{source:'emitter',hit:'cover'}},{type:'emitter_changed',tick:110,attemptId:0,data:{active:false}}];
  const steps=[{before:s(85,true),after:s(100,true),key:'wait',ms:250},{before:s(100,true),after:s(112,false),key:'e',ms:200},{before:s(112,false),after:s(201,false),key:'wait',ms:1500}];
  assert.equal(strategyMetrics('P06',steps,es).关机,1);assert.equal(strategyMetrics('P06',steps,es).救援,0);assert.equal(strategyMetrics('P06',steps,es).挡脉冲的输入段,1);
  const t={...trace('rescue',false),id:'P06',actions:steps.map(a=>({...a,phase:'first'})),events:es};
  t.frames=[steps[0].before,...steps.map(a=>a.after)].map((s,i)=>({tick:s.tick,attempt:0,outcome:'none',file:`f${i}`,phase:i===3?'end':'first'}));
  t.turns=steps.map((a,i)=>({file:`f${i}`,phase:'first',decision:{actions:[a]}}));
  assert.ok(decisionWindows(t)[2].tags.includes('关机后整周期无脉冲'));es.push({...es[0],tick:180});assert.ok(!decisionWindows(t)[2].tags.includes('关机后整周期无脉冲'));
});
test('calibration reverses real sides and drops intermediate evidence; receipt failures or inflated endpoint-only grades cannot pass',()=>{
  const p={id:'P05',artifactVersion:'fixture',coreProtocol:'playthrough-core-2',frames:['gate1','gate2','key1','key2'].map(file=>({file})),pairEvidence:{choice:['upper','lower'].map((branch,i)=>({run:'same',branch,condition:'entry',frame:`F00${i+1}`,contextFrame:`F00${i+3}`,action:'move',outcome:'opened',terminalFile:'win'+i}))}};
  const cs=stimuli(p);assert.deepEqual(cs[1].packet.frames.map(f=>f.file),['gate2','gate1','key2','key1']);assert.deepEqual(cs[2].packet.frames.map(f=>f.file),['win0','win1']);
  const gs=[3,4,2,2].map((level,i)=>({level,id:'decisions-control',model:'test',requestId:`receipt${i}`}));assert.equal(verdict(gs),'pass');
  const c={...p,kind:'calibration-not-score',packetDigest:createHash('sha256').update(JSON.stringify(p)).digest('hex'),cases:cs,grades:gs};validateCalibration(c,p,'test');
  assert.throws(()=>validateCalibration(c,p,'other'));assert.throws(()=>validateCalibration({...c,packetDigest:'old'},p,'test'));
  gs[3].level=4;assert.equal(verdict(gs),'needs-review');gs[1].requestId=null;assert.equal(verdict(gs),'insufficient');
  p.pairEvidence.choice[0].branch='lower';assert.throws(()=>stimuli(p));
});
test('unknown capability on missing trusted key, missing win, another document or another build (including P01)',()=>{
  const b={id:'P01',artifactVersion:'v'},s={attemptId:0,tick:50,outcome:'victory'};
  const p={...b,protocol:restartProtocol,key:'r',origin:123,endOrigin:123,navigations:0,before:s,after:s,inputs:[{code:'KeyR',trusted:true,attempt:0,tick:50}],events:[{type:'outcome_changed',attemptId:0,tick:50,data:{outcome:'victory'}}]};
  assert.equal(restartStatus(p,b),'unsupported');for(const change of [{events:[]},{artifactVersion:'old'},{inputs:[]},{navigations:1},{endOrigin:124},{error:'timeout'}])assert.equal(restartStatus({...p,...change},b),'unknown');
});
