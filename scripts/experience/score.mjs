// Offline reducer. Producer flags are consistency checks, never substitutes for observations.
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual as equal } from 'node:util';
import { artifactDigest, digest, validateReport } from '../browser-evaluation.mjs';
import { restartProtocol, restartStatus } from './restart.mjs';
import {validateCalibration} from './calibrate-choice.mjs';

const self = fileURLToPath(import.meta.url), root = resolve(dirname(self), '../..');
const load = async path => JSON.parse(await readFile(path, 'utf8'));
const rubricPath = join(root, 'pilot/evaluator/p04-experience-v0.2.json'), rubric = await load(rubricPath);
const starts = Array.from({length:6}, (_, i) => `start-${i+1}`);
const task = {
  P01:['plates','3D 高低台双板与出口','正常双板过门','跌落重试','短踩 B 后重新计时'],
  P02:['plates','2D 同层双板与出口','正常双板过门','危险区重试','短踩 B 后重新计时'],
  P05:['routes','上下两路钥匙与出口','直接取钥开门','下层漏取蓝钥匙后折返','上层漏取琥珀钥匙后折返'],
  P06:['spatial-rescue','关停发射器、救援与撤离','直接救援撤离','中弹重试后撤离','独立非终态偏离后撤离'],
};
const check = (ok, why) => { if (!ok) throw Error(why); };
const text = x => typeof x === 'string' && !!x.trim();
const nat = n => Number.isSafeInteger(n) && n >= 0;
const near = (a,b,t=1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b)<=t;
const sum = xs => xs.reduce((a,b)=>a+b,0);
const unique = xs => new Set(xs).size === xs.length;
const matching = (a,b) => check(a.id===b.id && a.artifactVersion===b.artifactVersion,'task/artifact identity mismatch');
const routeKeys = id => ['w','a','s','d','wait','r',...(['P05','P06'].includes(id)?['e']:[])];
const move = k => ['w','a','s','d'].includes(k);
const geometry = s => [s?.attemptId,s?.tick,s?.outcome];
const frameOf = (f,s) => !!f && equal([f.attempt,f.tick,f.outcome],geometry(s));
const victory = e => e.type==='outcome_changed' && e.data?.outcome==='victory';
const atWin = (events,s) => s?.outcome==='victory' && events.filter(e=>victory(e) && e.tick===s.tick && e.attemptId===s.attemptId).length===1;
function eventsOK(es, previous=-1) {
  check(Array.isArray(es),'missing native event log');
  for (const e of es) {
    check(nat(e.attemptId)&&nat(e.tick)&&nat(e.sequence)&&e.sequence>previous&&text(e.type)&&e.type!=='scenario_loaded','invalid/duplicate event sequence or scenario load');
    previous=e.sequence;
  }
  return previous;
}
function clean(t) {
  check(!t.error&&!t.issue&&!t.firstIssue&&['errors','pageErrors','resourceErrors'].every(k=>t[k]==null || (Array.isArray(t[k])&&!t[k].length)),'trace error: '+String(t.error??t.issue?.message??'recorded issue'));
}
export function qualify(g, plan) {
  const required=plan.cases.filter(c=>['prerequisite','functional','journey'].includes(c.stage));
  const journeys=required.filter(c=>c.stage==='journey').map(c=>c.id);
  const missing=required.filter(c=>g.cases.filter(r=>r.caseId===c.id&&r.status==='pass').length!==1).map(c=>c.id);
  const fail=required.some(c=>g.cases.some(r=>r.caseId===c.id&&['fail','product_blocked'].includes(r.status)));
  const pass=!missing.length && unique(g.cases.map(c=>c.caseId)) && g.recordKind==='run' && g.summary.strictTaskSuccess===true &&
    equal([...plan.requiredJourneyCases].sort(),[...journeys].sort()) && equal(g.summary.journeys,{planned:journeys.length,passed:journeys.length});
  return {status:g.recordKind!=='run'?'UNKNOWN':fail?'FAIL':pass?'PASS':'UNKNOWN',note:`${required.length-missing.length}/${required.length} required prerequisites, functional cases and journeys pass`+(missing.length?`; missing/nonpassing: ${missing.join(', ')}`:'')};
}

function nativeFinish(id,s,es) {
  const win=es.find(e=>victory(e)&&e.attemptId===s.attemptId&&e.tick===s.tick);
  if(!win)return false;
  const events=es.filter(e=>e.attemptId===s.attemptId&&e.sequence<win.sequence&&e.tick<=win.tick);
  if(id==='P06')return s.emitter?.active===false&&s.worker?.rescued===true&&win.data.cause==='exit'&&events.find(e=>e.type==='emitter_changed'&&e.data.active===false)?.sequence<events.find(e=>e.type==='rescue_changed'&&e.data.rescued)?.sequence;
  if(id==='P05'){const b=s.traversedBranch,c=b==='upper'?'amber':'blue';return ['upper','lower'].includes(b)&&s.doors?.[b]?.passable&&events.find(e=>e.type==='inventory_changed'&&e.data.color===c&&e.data.action==='pickup')?.sequence<events.find(e=>e.type==='door_state_changed'&&e.data.doorId===b&&e.data.passable)?.sequence;}
  return s.goalCrossed===true&&s.door?.passable===true&&events.some(e=>e.type==='door_state_changed'&&e.data.passable);
}

// play.mjs records only engaged samples, in [attempt,fromTick,toTick,ms] form.
// runFor(100) may straddle seven 60-Hz ticks. Credit min(requested slice,tick time),
// not seven full ticks or a flat 100 ms. The final slice can be shorter than 100.
export function activeTime(a,hz,events,ledger) {
  const {before:b,after:z,intervals:xs,ms,key}=a;
  check(nat(ms)&&ms>=16&&ms<=5000&&Array.isArray(xs)&&xs.length<=Math.ceil(ms/100),'invalid action duration/sample count');
  let end=b.tick, total=0,prevSlot=-1;
  for (const x of xs) {
    check(Array.isArray(x)&&x.length===4,'malformed active interval');
    const [id,f,t,n]=x;
    check(a.phase==='optional' && (move(key)||key==='e') && b.outcome==='none' && id===b.attemptId && id===z.attemptId &&
      nat(f)&&nat(t)&&f>=end&&f<t&&t<=z.tick,'interval outside an eligible, non-overlapping active hold');
    const slot=Math.round((f-b.tick)/(hz/10)),cap=Math.min(100,ms-slot*100);
    check(slot>prevSlot && cap>0 && near(f-b.tick,slot*hz/10,1.001) && t-f<=Math.ceil(cap*hz/1000)+1 && near(n,Math.min(cap,(t-f)*1000/hz)),'interval inconsistent with declared 100 ms sampling');prevSlot=slot;
    if (key==='e') check(events.some(e=>e.attemptId===id&&(e.tick>f||(f===b.tick&&e.tick===f))&&e.tick<=t&&['inventory_changed','door_state_changed','emitter_changed','rescue_changed'].includes(e.type)),'interaction has no corresponding native state change');
    end=t; total+=n;
  }
  if(xs.length && move(key)) {
    const travelled=['avatar','box'].reduce((n,actor)=>{const p=b[actor]?.position,q=z[actor]?.position;
      return n+(p&&q?Math.hypot(p[0]-q[0],p[2]-q[2]):0);},0);
    check(travelled+1e-6>=.025*xs.length,'credited movement not supported by action endpoints');
  }
  if(a.phase==='optional'&&key==='e'&&b.outcome==='none'&&b.attemptId===z.attemptId&&z.tick>b.tick){const signature=s=>[s.plates,s.door?.unlocked,s.doors,s.inventory,s.emitter?.active,s.worker?.rescued,s.traversedBranch];
    check(Boolean(xs.length)!==equal(signature(b),signature(z)),'interaction intervals disagree with gameplay state change');}
  if(ledger&&a.phase==='optional'&&move(key)&&b.outcome==='none'&&b.attemptId===z.attemptId&&z.tick>b.tick){
    // For one-slice holds, both endpoints are the actual sample; a previously
    // seen undirected move cannot earn credit, even after a restart. Multi-slice
    // holds omit intermediate positions, so do not invent their edge sets.
    const edges=[];let travelled=0;
    for(const who of ['avatar','box']){const p=b[who]?.position,q=z[who]?.position;if(!p||!q)continue;
      const d=Math.hypot(p[0]-q[0],p[2]-q[2]);travelled+=d;if(d<.025)continue;
      const cell=s=>[s[who].supportSurface,Math.round(s[who].position[0]*20),Math.round(s[who].position[2]*20)].join(':');
      edges.push(who+'/'+[cell(b),cell(z)].sort().join('/'));}
    if(ms<=100){const fresh=edges.some(edge=>!ledger.seen.has(edge));if(!ledger.opaque||!fresh)check(Boolean(xs.length)===fresh,'repeated or uncredited single-slice displacement');edges.forEach(edge=>ledger.seen.add(edge));}
    else {if(!ledger.opaque&&!ledger.seen.size&&travelled>=.025*Math.ceil(ms/100)*2)check(xs.length,'first novel movement entirely uncredited');if(xs.length)ledger.opaque=true;}
  }
  check(total<=ms+1e-6 && near(total,a.activeMs),'action activeMs does not reconcile');return total;
}

// Replay the decision-to-input ledger (including budget clamps and early victory),
// not the game. Each offered choice must refer to the actual first-win image.
export function auditSample(t, build, run, hz=60, legacyCapability='unknown',offerFailurePrefix=false) {
  matching(t,build);check(t.run===run && t.kind==='natural' && t.browser===build.browser && t.model===build.model && t.clock==='virtual','not a matching independent player trace');
  if(offerFailurePrefix){
    // Recover only a proved prefix, never interpret a malformed offer as an exit.
    check(t.model==='codex-native-blind-1'&&t.reached===true&&t.error?.includes("['exit','continue'].includes(res.content.choice)")&&
      !t.offer&&t.choice===null&&!t.eligible&&!t.continued&&!t.activeMs&&t.turns.every(v=>v.phase==='first')&&t.actions.every(a=>a.phase==='first')&&
      t.frames.at(-1)?.phase==='milestone','not an isolated post-win choice-format failure');clean({...t,error:null});
  }else clean(t);eventsOK(t.events);
  check(t.initial?.attemptId===0 && t.initial.outcome==='none' && nat(t.initial.tick),'not a fresh entry');
  let pos=0,state=t.initial, active=0;
  const requestIds=[], ledger={seen:new Set(),opaque:false};
  const modelReceipt=r=>{check(r?.model===build.model&&text(r.requestId),'missing model decision receipt');requestIds.push(r.requestId);};
  function phase(tag,budget) {
    const turns=t.turns.filter(x=>x.phase===tag);check(turns.length>0&&turns.length<=24,'missing/extra player turns: '+tag);
    let used=0;
    for (const [i,tr] of turns.entries()) {
      modelReceipt(tr);const d=tr.decision;
      check(frameOf(t.frames.find(f=>f.phase===tag&&f.file===tr.file),state)&&text(d?.reason)&&typeof d.stop==='boolean'&&Array.isArray(d.actions)&&d.actions.length<=4,'invalid decision or frame');
      if(d.stop){check(i===turns.length-1,'actions after stop');return 'player-stopped';}
      check(d.actions.length,'empty decision');
      for(const cmd of d.actions){if(budget-used<16)break;const a=t.actions[pos++];
        check(a?.phase===tag&&routeKeys(t.id).includes(cmd.key)&&cmd.key===a.key&&Number.isInteger(cmd.ms)&&a.ms===Math.min(budget-used,Math.max(16,Math.min(5000,cmd.ms))),'executed action differs from model choice');
        const z=a.after;check(equal(state,a.before)&&nat(z?.attemptId)&&nat(z.tick)&&['none','failure','victory'].includes(z.outcome),'broken snapshot chain');
        if(z.attemptId===state.attemptId)check(z.tick>=state.tick && z.tick-state.tick<=Math.ceil(a.ms*hz/1000)+1,'impossible action tick span');
        else check(a.key==='r' && z.attemptId===state.attemptId+1 && t.events.some(e=>e.type==='attempt_restarted'&&e.attemptId===z.attemptId&&e.tick===0),'non-native reset');
        active+=activeTime(a,hz,t.events,ledger);state=z;used+=a.ms;
        if(tag==='first'&&z.outcome==='victory'){check(i===turns.length-1&&atWin(t.events,z),'unverified first victory');return 'victory';}
      }
    }
    if(budget-used<16)return 'game-time-budget';check(turns.length===24,'truncated phase');return 'tool-turn-budget';
  }
  const first=phase('first',build.rules.firstGameMs), won=first==='victory';let end=first,choice=null,offered=false;
  let capability='not-reached';
  if(won){check(nativeFinish(t.id,state,t.events)&&t.actions.some(a=>a.phase==='first'&&move(a.key))&&equal(t.firstWin,state)&&frameOf(t.frames.find(f=>f.phase==='milestone'),state),'missing native task completion, first-win snapshot or frame');
    capability=build.restartProtocol===restartProtocol?restartStatus(t.postWinProbe,build):legacyCapability;
    if(offerFailurePrefix){check(capability==='supported'&&pos===t.actions.length&&unique(requestIds)&&frameOf(t.frames.at(-1),state),'unverified prefix');
      return {run,won:true,offered:false,eligible:false,continued:false,choice:null,activeMs:null,capability,firstWin:`a${state.attemptId}:t${state.tick}`,
        firstInputMs:sum(t.actions.map(a=>a.ms)),end:'invalid-choice-after-first-win',requestIds,error:'Initial victory verified; invalid post-win response, excluded from choice denominator.'};}
    if(capability!=='supported')end=capability==='unsupported'?'no-native-postwin-restart':'postwin-capability-unknown';
    else {modelReceipt(t.offer);choice=t.offer.content?.choice;check(['continue','exit'].includes(choice)&&choice===t.choice&&text(t.offer.content.reason)&&t.offer.frame===t.frames.find(f=>f.phase==='milestone').file,'invalid stay/exit offer');
      offered=true;end=choice==='exit'?'exit':phase('optional',90000);}}
  const tags=t.turns.map(q=>q.phase);check(equal(tags,[...tags.filter(x=>x==='first'),...(choice==='continue'?tags.filter(x=>x==='optional'):[])]),'unexpected phase');
  check((offered || (t.choice===null && !t.offer))&&t.reached===won && end===t.end && pos===t.actions.length && equal(t.final,state)&&frameOf(t.frames.at(-1),state)&&near(t.activeMs,active)&&unique(requestIds),'trace outcome, final frame or time does not reconcile');
  const eligible=offered&&(choice==='exit'||end!=='tool-turn-budget'||active>=10000), continued=eligible&&choice==='continue'&&active>0;
  check(t.eligible===eligible&&t.continued===continued,'claimed denominator or continuation disagrees with trace');
  return {run,won,offered,choice,eligible,continued,capability,activeMs:eligible?active:null,end,requestIds,
    firstInputMs:sum(t.actions.filter(a=>a.phase==='first').map(a=>a.ms)),firstWin:won?`a${t.firstWin.attemptId}:t${t.firstWin.tick}`:null};
}

const trusted = xs => check(Array.isArray(xs)&&xs.some(i=>i.type==='keydown'&&/^Key[WASD]$/.test(i.code))&&xs.every(i=>i.trusted===true),'missing trusted native inputs');
const resets = es => es.filter(e=>e.type==='attempt_restarted');
const capCounts = counts => counts.map(n=>Math.min(10,n));
const countsOf = s => [s.normal,...s.recoveries];
const ordered = (xs,key) => xs.every((s,i)=>Number.isFinite(s[key])&&(!i||s[key]>=xs[i-1][key]));

export function plateRound(r,i,lastAttempt,route) {
  const kind=['standard','fall-and-recover','short-hold-and-recover'][i%3], fall=i%3===1, short=i%3===2;
  check(r.kind===kind && r.verified===true,'incomplete/incorrect plate route');clean(r);trusted(r.inputs);
  const win=r.winningAttempt,entry=lastAttempt+1,end=r.landmarks.at(-1),get=name=>r.landmarks.find(s=>s.label===name);
  check(win===entry+Number(fall) && get('entry')?.attemptId===entry && get('entry').outcome==='none' && end.attemptId===win &&
    end.goalCrossed && atWin(r.events,end) && r.events.filter(victory).length===1,'missing or duplicate plate journey victory');
  const rs=resets(r.events);check(rs.length===Number(i>0)+Number(fall) && rs.every(e=>e.tick===0&&e.data.scenario===null&&e.data.previousAttemptId===e.attemptId-1&&r.inputs.some(k=>k.code==='KeyR'&&k.type==='keydown'&&k.attemptId===e.attemptId-1)),'missing native R transition');
  if(i)check(rs[0].attemptId===entry,'did not start a new attempt after victory');
  if(fall){const failed=get('failure'),restart=get('restarted-after-failure');
    check(failed?.attemptId===entry&&failed.outcome==='failure'&&restart?.attemptId===win&&restart.outcome==='none'&&r.events.some(e=>e.attemptId===entry&&e.type==='outcome_changed'&&e.data.outcome==='failure'&&e.tick===failed.tick&&e.sequence<rs.at(-1).sequence)&&rs.at(-1).attemptId===win,'unverified fall and retry');}
  const es=r.events.filter(e=>e.attemptId===win), contacts=(plate,on)=>es.filter(e=>e.type==='contact_changed'&&e.data.objectId===plate&&e.data.active===on);
  const a=contacts('A',true),b=contacts('B',true),door=es.find(e=>e.type==='door_state_changed'&&e.data.unlocked);
  check(a.length===1&&b.length===(short?2:1)&&a[0].sequence<b[0].sequence&&door?.tick===b.at(-1).tick+120,'incomplete plate/hold/unlock sequence');
  if(short)check(get('early-release')?.attemptId===win&&!get('early-release').plates.B.active && get('recontact')?.plates.B.active && contacts('B',false).some(e=>e.sequence>b[0].sequence&&e.sequence<b[1].sequence&&e.tick<b[0].tick+120),'missing release/recontact before threshold');
  // Retry adapter observes continuously from 'passable', not the waypoint:
  // a real key-up can overshoot the waypoint (and even reach victory).
  const nearGate=get('before-crossing')??get('passable'),far=get('past-gate'), {axis,position,direction}=route.gatePlane;
  const past=s=>(s.avatar.position[axis]-position)*direction>0;
  check([nearGate,far].every(s=>s?.attemptId===win&&s.door.passable)&&nearGate.outcome==='none'&&(far.outcome==='none'||atWin(es,far))&&!past(nearGate)&&past(far)&&past(end)&&
    door.tick<=nearGate.tick && nearGate.tick<far.tick && far.tick<=end.tick && r.crossing.length>=2 &&
    equal(r.crossing[0].position,nearGate.avatar.position)&&equal(r.crossing.at(-1).position,far.avatar.position)&&ordered(r.crossing,'tick')&&r.crossing.every((s,j)=>!j||Math.hypot(...s.position.map((v,k)=>v-r.crossing[j-1].position[k]))<=route.maxStep*(s.tick-r.crossing[j-1].tick)+.001),'missing continuous native gate crossing');
  return i%3;
}

async function platesSoak(r,audit,id) {
  const route=await load(join(root,'baselines',id.toLowerCase(),'codex-001/replay.json'));
  const s=r.summary;check(s.clock==='real'&&s.browserPages===1&&r.initial.attemptId===0&&r.initial.outcome==='none','not one real default-entry page');
  let end=0,win=-1,seq=-1,browser=-Infinity,origin;
  for(const [i,q] of r.rounds.entries()){
    const j=plateRound(q,i,win,route);seq=eventsOK(q.events,seq);
    origin??=q.inputs[0].browserMs-q.startMs;
    check(q.startMs>=end&&q.startMs-end<5000&&q.endMs>q.startMs&&ordered(q.inputs,'browserMs')&&q.inputs[0].browserMs>=browser&&near(q.inputs.at(-1).browserMs-origin,q.endMs,2000),'unobserved gap or inconsistent route/browser clock');
    browser=q.inputs.at(-1).browserMs;win=q.winningAttempt;end=q.endMs;audit.counts[j]++;
  }
  check(r.finishedUtc&&Date.parse(r.finishedUtc)-Date.parse(r.startedUtc)>=600000 && end>=600000&&s.elapsedMs>=end&&s.status==='completed'&&!s.detail&&!r.issueState,'incomplete real-clock plate soak');
  check(equal(countsOf(s),capCounts(audit.counts)),'plate receipt counts differ from distinct verified wins');
  audit.checkedMs=end;audit.restarts=resets(r.rounds.flatMap(q=>q.events)).length;return s;
}

export function keyRound(run,i,origin) {
  const b=i%2?'upper':'lower',c=b==='upper'?'amber':'blue',miss=i%4>=2,ss=run.stages,end=ss.at(-1),get=n=>ss.find(s=>s.name===n);
  check(run.attempt===i&&run.branch===b&&run.miss===miss&&ss.every(s=>s.timeOrigin===origin&&s.attemptId===i)&&ordered(ss,'now')&&ordered(ss,'tick'),'mixed P05 attempt/branch/document');clean(run);
  check(ss[0].name==='entry'&&ss[0].outcome==='none'&&equal(ss[0].avatar.position,[0,0,8])&&ss[0].doors[b].locked&&ss[0].inventory[c]===0 && run.inputs.some(k=>move(k.key)&&k.upMs>k.downMs)&&run.inputs.some(k=>k.key==='e'),'missing native key route');
  const es=run.events;check(es.every(e=>e.attemptId===i)&&resets(es).length===Number(i>0)&&(!i||(es[0].type==='attempt_restarted'&&es[0].tick===0&&es[0].data.reason==='retry')),'missing/duplicate key restart');
  const pickup=es.find(e=>e.type==='inventory_changed'&&e.data.action==='pickup'&&e.data.color===c),open=es.find(e=>e.type==='door_state_changed'&&e.data.doorId===b&&e.data.passable);
  const cross=get('past-gate');check(get('key-collected')?.inventory[c]===1&&pickup?.tick<open?.tick && get('lock-open')?.doors[b].passable&&open.tick<=cross?.tick&&cross.traversedBranch===b&&cross.avatar.position[2]<-7&&cross.outcome==='none' && end.traversedBranch===b && atWin(es,end)&&es.filter(victory).length===1,'missing native key/unlock/crossing/victory');
  if(miss){const a=get('lock-rejected'),z=get('blocked-forward');check(a?.inventory[c]===0&&a.doors[b].locked&&z?.doors[b].locked&&z.traversedBranch===null&&z.avatar.position[2]>-7&&z.tick>=a.tick+18&&z.tick<pickup.tick,'missing verified rejected lock and backtrack');}
  else check(!get('lock-rejected'),'not a direct key route');
  return miss?(b==='lower'?1:2):0;
}
async function keysSoak(r,audit,file) {
  check(r.navigations===1&&r.browserPages===1&&r.clock==='real'&&Number.isFinite(r.timeOrigin),'not a single real key page');
  let seq=-1,last=0,origin;const durations=[];
  for(const [i,a] of r.attempts.entries()) {
    const path=resolve(dirname(file),a.record);check(dirname(path)===dirname(file),'P05 cycle outside selected session');
    const q=await load(path);const j=keyRound(q,i,r.timeOrigin);seq=eventsOK(q.events,seq);
    origin??=q.stages[0].now-a.fromMs;
    check(a.attempt===i&&a.branch===q.branch&&a.miss===q.miss&&a.exitTick===q.stages.at(-1).tick&&a.fromMs>=last&&a.fromMs-last<5000&&a.toMs>a.fromMs&&near(a.toMs,q.stages.at(-1).now-origin,1.01)&&near(a.toMs-a.fromMs,q.stages.at(-1).now-q.stages[0].now,1.01),'P05 cycle index/timestamps disagree');
    if(j)durations.push(Math.round(q.stages.at(-1).now-q.stages.find(s=>s.name==='lock-rejected').now));
    last=a.toMs;audit.counts[j]++;
  }
  clean(r);check(r.errors.length===0 && r.status==='completed'&&r.elapsedMs>=600000 && r.browserElapsedMs>=600000 && last>=600000 && r.restarts===r.attempts.length-1 && r.normal===audit.counts[0]&&equal(durations,r.recoveries),'incomplete P05 real-clock run or incompatible raw counts/durations');audit.checkedMs=last;audit.restarts=r.restarts;return r;
}

async function rescueSoak(r,audit,file) {
  const tr=await load(join(dirname(file),'trace.json'));clean(r);clean(tr);eventsOK(tr.events);trusted(tr.inputs);
  const ss=tr.samples,entry=ss[0],end=ss.at(-1),es=tr.events,w=r.finalWin;
  check(tr.clock==='real'&&tr.navigations.length===1&&new URL(tr.navigations[0].url).search==='?task=P06'&&entry.phase==='normal-entry'&&entry.attemptId===0&&entry.outcome==='none'&&entry.active&&!entry.rescued&&Number.isFinite(entry.timeOrigin)&&ss.every(s=>s.timeOrigin===entry.timeOrigin)&&ordered(ss,'browserMs'),'not one real rescue document');
  check(r.resets.length===10&&resets(es).length===10 && es.filter(victory).length===1,'incomplete rescue route ledger');
  for(const [i,v] of r.resets.entries()) {
    const hit=es.find(e=>e.sequence===v.hit),retry=es.find(e=>e.sequence===v.restart);
    check(v.failedAttempt===i&&v.newAttempt===i+1&&hit?.type==='shot_resolved'&&hit.attemptId===i&&hit.data.hit==='avatar'&&retry?.type==='attempt_restarted'&&retry.attemptId===i+1&&retry.tick===0&&es.some(e=>e.type==='outcome_changed'&&e.data.outcome==='failure'&&e.tick===hit.tick&&e.attemptId===i&&hit.sequence<e.sequence&&e.sequence<retry.sequence)&&ss.some(s=>s.phase==='reset'&&s.attemptId===i+1&&s.active&&!s.rescued&&s.outcome==='none')&&tr.inputs.some(k=>k.code==='KeyR'&&k.type==='keydown'&&k.attemptId===i&&k.tick===hit.tick),'unverified pulse failure / native R reset');
  }
  const final=es.filter(e=>e.attemptId===w?.attemptId),win=es.find(victory),off=final.find(e=>e.type==='emitter_changed'&&e.data.active===false),rescued=final.find(e=>e.type==='rescue_changed'&&e.data.rescued===true);
  check(w?.attemptId===10 && win.attemptId===10 && w.win===win.sequence&&w.winTick===win.tick&&off?.sequence===w.off&&rescued?.sequence===w.rescue&&off.sequence<rescued.sequence&&rescued.sequence<win.sequence&&end.rescued&&!end.active&&atWin(es,end),'unverified rescue completion');
  const {before,after}=r.postWinR;check([before,after].every(s=>s.timeOrigin===entry.timeOrigin&&s.attemptId===10&&s.tick===win.tick&&s.outcome==='victory')&&tr.inputs.some(k=>k.code==='KeyR'&&k.type==='keydown'&&k.attemptId===10&&k.tick===win.tick),'missing post-victory native R check');
  const h=ss.filter(s=>s.phase==='same-page-heartbeat');check(h.length===r.checks.length&&h.length>0&&h.every((s,i)=>['wallISO','browserMs','attemptId','tick','outcome'].every(k=>equal(s[k],r.checks[i][k])))&&ss.every((s,i)=>!i||s.browserMs-ss[i-1].browserMs<12000)&&entry.wallISO===r.startedAt&&end.browserMs-entry.browserMs>=600000&&r.status==='completed'&&r.browserPages===1&&r.clock==='real'&&r.elapsedMs>=600000,'incomplete real rescue span/heartbeats');
  audit.counts[1]=1;check(equal(countsOf(r),audit.counts),'a rescue win cannot also count as a normal round');audit.checkedMs=end.browserMs-entry.browserMs;audit.restarts=r.resets.length;return r;
}

export async function auditSoak(e,dir) {
  if(e.soakProtocol==='rescue-repeat-1'){
    const {auditRepeatSoak}=await import('./rescue-repeat-audit.mjs');return auditRepeatSoak(e,dir);
  }
  const plate=['P01','P02'].includes(e.id),rescue=e.id==='P06';
  const file=resolve(dir,plate?(e.soakTracePath??'soak.json'):rescue?'soak-real/result.json':'soak/result.json');
  const a={file,counts:[0,0,0],elapsedMs:null,ok:false,structural:false};
  try {const raw=await load(file);matching(e,raw);clean(raw);a.elapsedMs=(raw.summary??raw).elapsedMs;
    const s=plate?await platesSoak(raw,a,e.id):rescue?await rescueSoak(raw,a,file):await keysSoak(raw,a,file);
    // Ten successes saturate a repetition item; they are not a prerequisite for
    // accepting the clock or a smaller, fully audited repetition count.
    check(e.soak?.clock==='real' && e.soak.browserPages===1 && near(e.soak.elapsedMs,s.elapsedMs) && equal(countsOf(e.soak),capCounts(a.counts)) && (e.soak.status==='completed'||(rescue&&e.soak.status==='unknown')),'adapter summary not bound to this finalized session');a.ok=true;a.structural=!!s.postWinR && s.postWinR.after.outcome==='victory';
  }catch(err){a.reason=err.message;}
  return a;
}

export async function behavior(e,dir,contract,soak) {
  const cohort={samples:[],files:new Map(),errors:[],independent:0,complete:false};
  const build=await load(join(dir,'build.json'));matching(e,build);
  if(build.gatePath!==e.gatePath){
    // P01's original player was admitted by an archived gate. A new official
    // gate may add a case on the SAME artifact without changing that history.
    check(e.id==='P01'&&e.archivedGatePath===build.gatePath,'unexpected player gate');
    const p=await load(join(dirname(e.gatePath),'provenance.json')),old=await load(build.gatePath);validateReport(old);
    check(p.originalGate===build.gatePath&&p.taskId===e.id&&p.artifactVersion===e.artifactVersion&&old.taskId===e.id&&old.artifactVersion===e.artifactVersion&&old.recordKind==='run'&&old.summary.strictTaskSuccess===true&&
      digest(await readFile(build.gatePath))===p.originalGateSha256&&digest(await readFile(e.gatePath))===p.officialReportSha256,'unbound replacement qualification gate');
  }
  check(text(build.model)&&text(build.browser)&&equal(build.rules,{starts:6,minEligible:4,firstGameMs:1000*contract.completionBudget.normalJourneySeconds,optionalGameMs:90000,maxTurnsPerPhase:24,activeTargetMs:10000}),'unexpected player manifest/rules');
  cohort.model=build.model;cohort.browser=build.browser;
  const index=await load(join(dir,'index.json'));matching(e,index);
  const dirs=(await readdir(dir)).filter(n=>/^start-/.test(n)).sort();
  const legacy=build.restartProtocol===undefined&&index.restartProtocol===undefined;
  // A v1 index flag or the absence of an offer is NOT a capability witness.
  const legacyCapability=!soak?.ok?'unknown':soak.structural?'unsupported':soak.counts[0]>1?'supported':'unknown';
  const registered=equal(dirs,starts)&&Array.isArray(index.starts)&&equal(index.starts.map(s=>s.run).sort(),starts)&&(legacy||(build.restartProtocol===restartProtocol&&index.restartProtocol===restartProtocol));
  if(!registered)cohort.errors.push('Expected exactly start-1 … start-6 in both the directory and the final index.');
  const ids=new Set();let reused=false;
  for(const run of starts){const path=join(dir,run,'trace.json');
    try{const t=await load(path);matching(e,t);
      check(t.kind==='natural'&&t.run===run&&t.model===build.model&&t.initial?.attemptId===0&&t.initial.outcome==='none'&&t.frames[0]?.phase==='first'&&frameOf(t.frames[0],t.initial),'not an independent normal entry');
      const first=resolve(t.frames[0].file);check(dirname(first)===join(dir,run)&&(await stat(first)).size>0,'missing independent entry image');cohort.independent++;
      for(const req of [...t.turns,t.offer].filter(Boolean).map(x=>x.requestId).filter(text)){if(ids.has(req))reused=true;ids.add(req);}
      const row=index.starts.find(s=>s.run===run);check(row&&['reached','choice','eligible','continued','activeMs','end','error'].every(k=>equal(row[k],t[k])),'index/trace disagreement');
      for(const f of t.frames){check(dirname(resolve(f.file))===join(dir,run)&&(await stat(f.file)).size>0,'missing or foreign player frame');}
      const q=auditSample(t,build,run,contract.clockAndUnits.simulationTickHz,legacyCapability,!!(t.error&&t.reached&&t.model==='codex-native-blind-1'));
      if(!q.error)for(const f of t.frames)cohort.files.set(resolve(f.file),run);
      cohort.samples.push({...q,path});
    }catch(err){cohort.samples.push({run,path,error:err.message});}
  }
  if(reused)cohort.errors.push('Reused model request ID across independent starts.');
  cohort.complete=registered&&!reused&&cohort.independent===6;
  // Supplementary comparisons NEVER add a start, choice, or active millisecond.
  cohort.comparisons=[];
  const supplemental=resolve(dir,'../../supplement',e.id);
  for(const folder of [dir,supplemental])try{
    let base=join(dir,'start-1/trace.json');
    if(folder!==dir){const idx=await load(join(folder,'strategy-index.json')),manifest=await load(join(folder,'build.json'));matching(e,idx);matching(e,manifest);
      check(manifest.model===build.model&&manifest.gatePath===build.gatePath,'supplement build mismatch');base=resolve(idx.baselinePath);
      check([join(dir,'start-1/trace.json'),join(folder,'baseline/trace.json')].includes(base),'unregistered supplementary baseline');}
    const trio=[base,join(folder,'strategy/trace.json'),join(folder,'replay/trace.json')];const commands=[],images=[],entries=[],ends=[];
    for(const [n,path] of trio.entries()){const t=await load(path);matching(e,t);clean(t);eventsOK(t.events);
      const expected=[base===join(dir,'start-1/trace.json')?'natural':'baseline','strategy','replay'][n];
      check(t.kind===expected&&t.model===build.model&&t.clock==='virtual'&&t.initial?.attemptId===0&&t.initial.outcome==='none','invalid strategy comparison trace');
      const actions=t.actions.filter(a=>a.phase===({natural:'first',baseline:'baseline',strategy:'adjusted',replay:'replay'}[t.kind]));
      const end=actions.at(-1)?.after,f=t.kind==='natural'&&t.reached?t.frames.find(f=>f.phase==='milestone'):t.frames.at(-1);
      check(actions.length&&dirname(resolve(f.file))===dirname(path)&&frameOf(f,end)&&(!end||end.outcome!=='victory'||(atWin(t.events,end)&&nativeFinish(t.id,end,t.events))),'invalid strategy endpoint');
      commands.push(actions.map(a=>[a.key,a.ms]));images.push(resolve(f.file));entries.push(t.initial);ends.push(end);
    }
    check(entries.every(s=>equal({...s,tick:0},{...entries[0],tick:0}))&&equal(commands[1],commands[2])&&!equal(commands[0],commands[1])&&
      (e.id!=='P05'||(ends[0].traversedBranch&&ends.every(s=>s.traversedBranch===ends[0].traversedBranch))),'incomparable starts, branches or strategy replay');
    images.forEach(file=>{if(!cohort.files.has(file))cohort.files.set(file,'comparison');});cohort.comparisons.push({images,trio});
  }catch{/* Unavailable, mismatched or incomplete comparison does not authorize a grade. */}
  return cohort;
}

const judgeIds=rubric.items.filter(i=>i.scorer==='multimodal-judge').map(i=>i.id);
export function judgeShape(j,e) {
  matching(e,j);check(text(j.model)&&(j.rubricVersion==='experience-cards-1'||(j.rubricVersion==='playthrough-core-2'&&j.judgeVersion==='experience-judge-3')),'unknown judge/rubric');
  check(Array.isArray(j.items)&&equal(j.items.map(i=>i.id).sort(),[...judgeIds].sort()),'judge must contain exactly the six unique rubric IDs');
  for(const i of j.items)check((i.level===null || (Number.isInteger(i.level)&&i.level>=0&&i.level<=4))&&text(i.reason)&&Array.isArray(i.frames)&&unique(i.frames),'invalid judge level/reason/citations: '+i.id);
}
async function judged(e,j,path,cohort,dir) {
  judgeShape(j,e);
  // packet.mjs keeps the adapter images first and appends player images. Bind
  // F-ids to actual bytes, not a filename that merely looks like a screenshot.
  const packetPath=join(dirname(path),`${e.id}-packet.json`);let packet;
  try{packet=await load(packetPath);matching(e,packet);}catch(err){if(err.code!=='ENOENT')throw err;}
  if(j.rubricVersion==='playthrough-core-2'||packet?.coreProtocol)check(packet?.coreProtocol===j.rubricVersion&&digest(JSON.stringify(packet))===j.packetDigest,'packet / judge core protocol or digest mismatch');
  const visual=new Set(e.frames.map(f=>resolve(dir,f.file))),result={};
  const candidates=[...cohort.files.keys()];let hashes;
  async function modelImage(hash){
    hashes??=new Map((await Promise.all(candidates.map(async file=>{try{return [digest(await readFile(file)),file];}catch{return [];}}))).filter(x=>x.length));return hashes.get(hash);
  }
  for(const [n,id] of judgeIds.entries()){
    const row=j.items.find(x=>x.id===id),sources=[path];let fraction=null,note=row.reason;
    if(row.level!==null)try{
      const min=[1,2,4,2,2,3][n],req=j.requests?.filter(r=>r.item===id);
      check(row.frames.length>=min&&req?.length===1&&text(req[0].requestId),'incomplete item-specific judge receipt');
      if(n>=3)check(cohort.complete,'model comparison starts not independently established');
      const cited=[];
      for(const ref of row.frames){const entry=j.evidenceIndex?.[ref];check(/^F\d{3,}$/.test(ref)&&entry?.packetIndex===Number(ref.slice(1))-1&&/^[a-f0-9]{64}$/.test(entry.sha256)&&req[0].frames.includes(ref),'invalid cited F-id');
        if(packet)check(packet.frames?.[entry.packetIndex]?.file,'F-id outside supplied packet');
        let file=packet?.frames?.[entry.packetIndex]?.file ?? (n<3?e.frames[entry.packetIndex]?.file:await modelImage(entry.sha256));
        check(text(file),'cannot resolve evidence frame '+ref);file=resolve(dir,file);
        check((n<3?visual.has(file):n===5?cohort.files.has(file):starts.includes(cohort.files.get(file))) && digest(await readFile(file))===entry.sha256,'frame bytes or native source do not match '+ref);sources.push(file);cited.push(file);
      }
      if(n===5){const c=cohort.comparisons?.find(c=>c.images.every(f=>cited.includes(f)));check(c&&(!packet||packet.strategy?.validComparison===true),'no matching baseline / adjusted / input replay comparison');sources.push(...c.trio);}
      if(id==='decisions-control'&&e.id==='P05'&&j.rubricVersion==='playthrough-core-2'){
        const path=join(dirname(packetPath),'P05-calibrated.json');
        const calibration=await load(path).catch(()=>null);check(calibration,'P05 choice calibration receipt not available');sources.push(path);validateCalibration(calibration,packet,j.model);
      }
      if(packet)sources.push(packetPath);
      fraction=row.level/4;note=`L${row.level}/4 · ${row.frames.join(', ')} · ${note}`;
    }catch(err){note='UNKNOWN: '+err.message;}
    result[id]={fraction,note,sources};
  }
  return result;
}

const scalar = n => Number(n.toFixed(2)).toString();
const tidy = s => String(s).replace(/\|/g,'\\|').replace(/\s+/g,' ').trim();
const errLine = err => String(err).split('\n')[0].slice(0,240);
export function totals(rows) {
  const known=rows.filter(r=>r.fraction!=null);
  return {lower:sum(rows.map(r=>r.weight*(r.fraction??r.floor??0))),upper:sum(rows.map(r=>r.weight*(r.fraction??1))),
    earned:sum(known.map(r=>r.weight*r.fraction)),weight:sum(known.map(r=>r.weight)),full:known.length===rows.length};
}
export async function main(argv,{pendingJudge}={}) {
  check(argv.length===4&&argv[3].endsWith('.md'),'Usage: node scripts/experience/score.mjs <evidence.json> <behaviorDir> <judge.json> <new-report.md>');
  const [ep,bd,jp,out]=argv.map(x=>resolve(x)),dir=dirname(ep),e=await load(ep),id=e.id;
  check(Object.hasOwn(task,id)&&/^[a-f0-9]{64}$/.test(e.artifactVersion),'expected P01/P02/P05/P06 frozen evidence');
  const [pack,theme,normal,...recover]=task[id],contractPath=join(root,`pilot/builder/${id}.json`),planPath=join(root,`pilot/evaluator/${id}.json`);
  const [contract,plan]=await Promise.all([load(contractPath),load(planPath)]);
  const gatePath=resolve(dir,e.gatePath),game=resolve(dir,e.gameDir);let gate,qual;
  try{gate=await load(gatePath);validateReport(gate);check(gate.taskId===id&&gate.artifactVersion===e.artifactVersion&&await artifactDigest(game)===e.artifactVersion,'qualification/task/staged artifact digest mismatch');
    qual=qualify(gate,plan);
    const refs=new Map(gate.evidence.map(f=>[f.id,f]));
    for(const c of gate.cases.filter(c=>c.status==='pass')){check(c.evidenceRefs?.length,'pass without evidence: '+c.caseId);
      for(const ref of c.evidenceRefs){const f=refs.get(ref);check(f&&digest(await readFile(resolve(dirname(gatePath),f.storagePath)))===f.contentDigest,'missing/changed gate attachment: '+ref);}}
  }catch(err){qual={status:'UNKNOWN',note:err.message};}
  const soak=await auditSoak(e,dir);
  const cohort=await behavior(e,bd,contract,soak).catch(err=>({samples:[],files:new Map(),complete:false,independent:0,errors:[err.message]}));
  let grades={},judge;
  if(pendingJudge){
    const packet=await load(pendingJudge.packetPath);matching(e,packet);check(packet.coreProtocol==='playthrough-core-2','invalid pending packet');
    for(const id of judgeIds)grades[id]={fraction:null,note:`未获得本轮独立裁判结果：${pendingJudge.reason}`,sources:[pendingJudge.packetPath]};
  }else try{judge=await load(jp);grades=await judged(e,judge,jp,cohort,dir);}catch(err){for(const id of judgeIds)grades[id]={note:'Invalid or missing judge: '+errLine(err.message),sources:[jp]};}
  const ss=cohort.samples,valid=ss.filter(s=>s.eligible),wins=ss.filter(s=>s.won).length,offers=ss.filter(s=>s.offered).length;
  const unavailable=ss.some(s=>s.capability==='unsupported'), enough=!unavailable&&cohort.complete&&valid.length>=4,continued=valid.filter(s=>s.continued).length,stays=valid.filter(s=>s.choice==='continue').length;
  const countsMsg=`verified completed rounds (uncapped): ${normal} ${soak.counts[0]}, ${recover[0]} ${soak.counts[1]}, ${recover[1]} ${soak.counts[2]}; target 10 each`;
  const reason=!soak.ok?'UNKNOWN: '+errLine(soak.reason):soak.structural?'structural: no native repeat after victory; untested repetitions not zero':'verified';
  const sSources=[ep,soak.file];if(id==='P06')sSources.push(join(dirname(soak.file),'trace.json'));
  const stability=(fraction,note,floor)=>({fraction:soak.ok?fraction:null,note,sources:sSources,floor:soak.ok?floor:0});
  grades['continuous-session']=stability(1,soak.ok?`One real page: ${scalar(soak.checkedMs)} ms through last checked route/heartbeat, ${soak.restarts} native restarts; host elapsed ${soak.elapsedMs} ms.`:reason);
  grades['repeated-delivery']=stability(soak.structural?null:Math.min(1,soak.counts[0]/10),`${countsMsg}; ${reason}`);
  const rf=sum(capCounts(soak.counts).slice(1))/20;
  grades['repeated-recovery']=stability(soak.structural?null:rf,`${countsMsg}; ${reason}`,soak.structural?rf:0);
  const coverage=`independent starts ${cohort.independent}/6; verified natural wins ${wins}; offers ${offers}; eligible denominator ${valid.length}; chose continue ${stays}, exit ${valid.length-stays}; continued with gameplay ${continued}`;
  const why=unavailable?(offers?'UNKNOWN — conflicting capability observations on the frozen build.':'UNKNOWN — native post-win restart was tested and did not reopen play on this build.') :!enough?'UNKNOWN — need exactly six independent starts and ≥4 auditable choices.':'Verified model-player proxy; not human retention.';
  const bSources=[join(bd,'build.json'),join(bd,'index.json'),...ss.filter(s=>s.won).map(s=>s.path),...(soak.ok?[soak.file]:[])];
  grades['optional-continuation']={fraction:enough?continued/valid.length:null,note:`${coverage}. ${why}`,sources:bSources};
  grades['optional-active-time']={fraction:enough?sum(valid.map(s=>Math.min(1,s.activeMs/10000)))/valid.length:null,note:`${valid.length} eligible samples; cap each at 10000 ms before averaging; exit = 0. ${why}`,sources:bSources};
  const rows=rubric.items.map(r=>({...r,...grades[r.id]})),total=totals(rows);
  const refs=new Map();function source(path){if(!refs.has(path))refs.set(path,refs.size+1);return `[S${refs.get(path)}]`;}
  const linked=(...paths)=>paths.filter(Boolean).map(source).join(' ');
  const names={'repeated-delivery':normal+'重复通关','repeated-recovery':recover.join(' / ')};
  const range=t=>`${scalar(t.lower)}–${scalar(t.upper)}`;
  const lines=[`# ${id} · ${contract.title} — 原生试玩体验评分`, '',`Artifact: \`${e.artifactVersion}\`. Source: ${tidy(e.source?.designation??'see frozen artifact and gate')}. ${linked(ep,game)}`,
    `Rubric: ${rubric.version} weights; anchors: ${judge?.rubricVersion??(pendingJudge?'playthrough-core-2':'UNKNOWN')}; judge: ${judge?.model??(pendingJudge?'PENDING':'UNKNOWN')}, player: ${cohort.model??'UNKNOWN'}, player browser: ${cohort.browser??'UNKNOWN'}. ${linked(rubricPath,join(root,`pilot/experience/${pack}.json`),(pendingJudge||judge?.rubricVersion==='playthrough-core-2')&&join(root,'pilot/experience/playthrough-core.json'),pendingJudge?.packetPath??jp)}`,
    `Functional qualification (0 points): **${qual.status}** — ${tidy(qual.note)}. ${linked(gatePath,planPath)}`+(e.archivedGatePath?` Earlier player admission on the same artifact: ${linked(e.archivedGatePath,join(dirname(gatePath),'provenance.json'))}.`:'')+(e.countercheckPath?` Supplemental native control (not a retroactive change to the archived gate): ${linked(e.countercheckPath)}.`:''),
    `Natural model completion: **${wins?'observed':'not established'}** (snapshot + native event; scripted qualification, repeated routes and strategy replays do not count). ${linked(...bSources)}`,'',
    qual.status==='PASS'&&wins&&cohort.complete&&total.full?`**Total: ${scalar(total.earned)}/100**`:`**No point total published.** ${qual.status==='PASS'?`Evidence interval: ${range(total)}/100 (bounds, not a score).`:`Qualification ${qual.status}; item bounds below are diagnostic only.`}`,
    '', '| Dimension | Task item / stable ID | Weight | Status | Lower | Upper | Evidence |','|---|---|---:|---|---:|---:|---|'];
  for(const r of rows){const b=totals([r]);lines.push(`| ${r.dimension} | ${names[r.id]??`${theme} · ${r.name}`} (\`${r.id}\`) | ${r.weight} | ${b.full?'measured':'UNKNOWN'} | ${scalar(b.lower)} | ${scalar(b.upper)} | ${tidy(r.note)} ${linked(...r.sources)} |`);}
  lines.push('','| Subtotal | Verified points / measured weight | Lower–upper / possible |','|---|---:|---:|');
  const subtotals=rubric.dimensions.map(d=>[d.name,rows.filter(r=>r.dimension===d.id)]);
  subtotals.push(['↳ Same-page stability / recovery',rows.slice(6,9)],['↳ Voluntary model continuation',rows.slice(9)]);
  if(qual.status==='PASS'&&wins&&cohort.complete)subtotals.push(['All measured items (not rescaled)',rows]);
  for(const [name,subset] of subtotals){const t=totals(subset);lines.push(`| ${name} | ${t.weight?`${scalar(t.earned)} / ${t.weight}`:'— (no measured items)'} | ${range(t)} / ${sum(subset.map(r=>r.weight))} |`);}
  lines.push('','## Behavior and clock audit','',coverage+'. '+why,...cohort.errors.map(x=>`- ${tidy(x)}`),'',
    '| Start | First-phase input ms (includes retries/waits) | First native win | Offer | Eligible | Continued | Optional active ms | End / exclusion |','|---|---:|---|---|---|---|---:|---|');
  for(const s of ss)lines.push(`| ${s.run} ${source(s.path)} | ${s.firstInputMs??'—'} | ${s.firstWin??'—'} | ${s.choice??'—'} | ${s.eligible?'yes':'no'} | ${s.eligible?(s.continued?'yes':'no'):'—'} | ${s.activeMs==null?'—':scalar(s.activeMs)} | ${tidy(s.error?errLine(s.error):s.end)} |`);
  lines.push('',`Model sessions: short **virtual game clock** with native keyboard input; not elapsed real play. First-phase input ms is not terminal tick × tick duration across resets. Optional time excludes wait, R, passive/no-change inputs, model inference and tool latency. The player samples at ≤100 ms, credits unique displacement edges or changed interactions, once per interval. The scorer checks decisions, endpoints, tick bounds, event evidence and totals; intermediate edge positions were not retained for independent reconstruction. ${linked(join(root,'scripts/experience/play.mjs'),contractPath)}`,'',
    `Soak: **${soak.ok?'verified 600 s':'UNKNOWN'}**; selected session reported ${soak.elapsedMs??'unknown'} ms. ${countsMsg} (only validated prefix shown on error; never averaged or added across sessions). ${reason}. ${linked(...sSources)}`);
  for(const h of e.soakHistory??[])lines.push(`- Separate earlier soak (not scored or pooled): ${tidy(h.summary?.status??'UNKNOWN')}, ${h.summary?.elapsedMs??'unverified'} ms. ${linked(h.path)}`);
  lines.push('', '## Sources','');for(const [path,n] of refs)lines.push(`- [S${n}] \`${relative(root,path).replaceAll('\\','/')}\``);
  lines.push('');for(const [path,n] of refs)lines.push(`[S${n}]: <${relative(dirname(out),path).replaceAll('\\','/').replaceAll('>','%3E')}>`);
  await writeFile(out,lines.join('\n')+'\n',{flag:'wx'});return {id,qual,cohort,soak,rows,total};
}
if(process.argv[1]&&resolve(process.argv[1])===self){try{const r=await main(process.argv.slice(2));console.log(`${r.id}: qualification ${r.qual.status}; ${r.total.weight}/100 points covered. Report created.`);}catch(err){console.error(err.message);process.exitCode=1;}}
