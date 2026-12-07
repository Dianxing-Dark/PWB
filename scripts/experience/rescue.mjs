// P06 only: the repository reference, never a generated game. Run from the PWB root:
// node scripts/experience/rescue.mjs prepare|exercise
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdir, mkdtemp, readFile, readdir, rename, writeFile} from 'node:fs/promises';
import {basename, dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {artifactDigest, digest, readJson, runVariant, validateReport} from '../browser-evaluation.mjs';
import {cases, checkSetup, primaryReplay as route} from '../line-of-fire-cases.mjs';
import {serveReference} from '../server.mjs';

const self = fileURLToPath(import.meta.url), repo = resolve(dirname(self),'../..');
const home = join(repo,'runs/pwb-exp-dec06/rescue');
const source = join(repo,'references/line-of-fire');
const urlPath = '/?task=P06'; // normal entry (task selector, NOT a local scenario)
const dst = out => out && basename(resolve(out))==='pwb-exp-dec06' ? join(resolve(out),'rescue') : resolve(out ?? home);
const json = async path => JSON.parse(await readFile(path,'utf8'));
async function save(path, value) {
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp,JSON.stringify(value,null,2)+'\n'); await rename(tmp,path);
}
async function browser() {
  const executablePath = process.env.CHROME_PATH || ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/chromium','/usr/bin/google-chrome'].find(existsSync);
  assert.ok(executablePath,'Set CHROME_PATH to the local Chrome executable.');
  return chromium.launch({executablePath,headless:true,args:['--disable-background-networking','--disable-sync','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-renderer-backgrounding','--disable-background-timer-throttling']});
}
async function stage(out,transform=(_name,data)=>data) {
  const gameDir = join(out,'game');
  const files = {'index.html':join(source,'index.html'),'game.mjs':join(source,'game.mjs'),'world.mjs':join(source,'world.mjs'),
    'p01-style.css':join(repo,'references/p01/style.css'),...Object.fromEntries(['three.module.js','three.core.js'].map(n=>['vendor/'+n,join(repo,'node_modules/three/build',n)]))};
  await mkdir(join(gameDir,'vendor'),{recursive:true});
  for(const [name,from] of Object.entries(files)) {
    const to=join(gameDir,name), data=transform(name,await readFile(from));
    if(!existsSync(to)) await writeFile(to,data,{flag:'wx'}).catch(e=>{if(e.code!=='EEXIST')throw e;});
    assert.ok(data.equals(await readFile(to)),`Staged ${name} differs from source`);
  }
  assert.deepEqual((await readdir(gameDir)).sort(),['game.mjs','index.html','p01-style.css','vendor','world.mjs']);
  assert.deepEqual((await readdir(join(gameDir,'vendor'))).sort(),['three.core.js','three.module.js']);
  return gameDir;
}

// Reach the registered armed-worker pose by walking, rather than loading it. Prior
// protected pulses may exist; the on-site denial predicate itself is unchanged.
async function armedWorker(test) {
  await test.go([-.35,-.82]);
  const first=await test.sample();
  await test.until(s=>s.tick>=first.tick-first.tick%90+90,2400,'Expected a protected pulse.');
  await test.go([-.35,-1.15]); await test.go([.45,-1.15]);
  await test.page.keyboard.down('d');
  try { await test.move('s',s=>s.avatar.position[2]>=.03,1300); } finally {await test.page.keyboard.up('d');}
  await test.go([3.1,.06]);
  checkSetup(await test.sample(),'worker_unsecured',route);
  test.notes.nativeSetup='Default entry, no local scenario. Earlier protected pulses allowed.';
  return cases.rescue_while_armed(test);
}
const gateInputs=['scripts/browser-evaluation.mjs','scripts/line-of-fire-cases.mjs','scripts/server.mjs','scripts/artifact-preflight.mjs','scripts/evaluation-summary.mjs','pilot/builder/P06.json','pilot/evaluator/P06.json','pilot/evaluator/run-report.schema.json','package-lock.json'];
async function gateVersion() {
  return digest(JSON.stringify([urlPath,armedWorker.toString(),route,await Promise.all(gateInputs.map(async n=>[n,digest(await readFile(join(repo,n)))]))]));
}
async function verifyGate(gatePath,gameDir) {
  const gate=await json(gatePath); validateReport(gate);
  assert.equal(gate.taskId,'P06'); assert.equal(gate.artifactVersion,await artifactDigest(gameDir));
  assert.equal(gate.evaluatorVersion,await gateVersion()); assert.equal(gate.summary.strictTaskSuccess,true);
  assert.ok(gate.cases.length===10&&gate.cases.every(c=>c.status==='pass')); assert.deepEqual(gate.summary.journeys,{planned:2,passed:2});
  for(const e of gate.evidence) {
    const bytes=await readFile(join(dirname(gatePath),e.storagePath));assert.equal(digest(bytes),e.contentDigest);
    if(e.evidenceType==='case_trace') {
      const tr=JSON.parse(bytes);assert.equal(tr.scenarioId,'default');assert.ok(!tr.stateEvents.some(e=>e.type==='scenario_loaded'));
    }
  }
  return gate;
}
export async function prepare(id,out=home) {
  assert.equal(id,'P06'); out=dst(out);
  return prepareStaged(id,out,await stage(out));
}
async function prepareStaged(id,out,gameDir) {
  const gatePath=join(out,'gate/P06/report.json');
  if(!existsSync(gatePath)) {
    const run=await mkdtemp(join(out,'gate-run-')), b=await browser();
    try {
      const server=await serveReference(0,gameDir);
      try {
        const plan=await readJson('pilot/evaluator/P06.json');
        plan.cases.find(c=>c.id==='rescue_while_armed').scenario='default';
        const gate=await runVariant(b,run,{layout:id,route,server:{url:new URL(urlPath,server.url).href},artifactDirectory:gameDir,
          artifactVersion:await artifactDigest(gameDir),evaluatorVersion:await gateVersion(),plan,contract:await readJson('pilot/builder/P06.json'),
          cases:{...cases,rescue_while_armed:armedWorker},replayClock:'virtual'});
        assert.equal(gate.summary.strictTaskSuccess,true,`Gate not qualified; see ${run}`);
      } finally {await server.close();}
      await rename(run,dirname(dirname(gatePath))).catch(e=>{if(!existsSync(gatePath))throw e;});
    } finally {await b.close();}
  }
  await verifyGate(gatePath,gameDir);
  return {gameDir,gatePath,urlPath,playGoal:'Rescue the worker and reach the exit.',controls:'W/A/S/D move; E interacts; R retries after failure.',actorPosition:'avatar.position',interactKeys:['e'],restartKey:'r'};
}
if(process.argv[1] && resolve(process.argv[1])===self && process.argv[2]==='prepare') console.log(JSON.stringify(await prepare('P06',process.argv[3]),null,2));

const sleep = ms=>new Promise(r=>setTimeout(r,ms));
const gap = (a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const stamp = ()=>new Date().toISOString();
// Only input events drive the artifact. The observer reads the game's public
// snapshot/event interface and rendered text, never the simulation internals.
async function session(b, server, real, label, width=960) {
  const page=await b.newPage({viewport:{width,height:width===960?720:530},deviceScaleFactor:1});
  const record={label,clock:real?'real':'controlled',browser:b.version(),inputs:[],events:[],samples:[],navigations:[],pageErrors:[],resourceErrors:[]};
  page.on('framenavigated',f=>{if(f===page.mainFrame())record.navigations.push({url:f.url(),wallISO:stamp()});});
  page.on('pageerror',e=>record.pageErrors.push({wallISO:stamp(),message:e.message}));
  page.on('response',r=>{if(r.status()>=400)record.resourceErrors.push({url:r.url(),status:r.status()});});
  page.on('console',m=>{if(m.type()==='debug'&&m.text().startsWith('P06-input:'))record.inputs.push(JSON.parse(m.text().slice(10)));});
  await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(server.url).origin?r.continue():r.abort());
  await page.addInitScript(()=>{
    for(const type of ['keydown','keyup']) addEventListener(type,e=>{
      const s=window.__gameTest?.getSnapshot();
      console.debug('P06-input:'+JSON.stringify({type,code:e.code,trusted:e.isTrusted,attemptId:s?.attemptId,tick:s?.tick,browserMs:performance.now()}));
    });
  });
  if(!real){await page.clock.install({time:new Date('2020-01-01T00:00:00Z')});await page.clock.pauseAt(new Date('2020-01-01T00:00:10Z'));}
  assert.ok((await page.goto(new URL(urlPath,server.url).href)).ok());
  await page.waitForFunction(()=>!!window.__gameTest?.getSnapshot,undefined,{polling:50});
  const delay=real?sleep:ms=>page.clock.runFor(ms);
  if(!real)await delay(60);
  const sample=async phase=>{
    const {events,...s}=await page.evaluate(after=>{
      const state=window.__gameTest.getSnapshot();
      return {browserMs:performance.now(),timeOrigin:performance.timeOrigin,tick:state.tick,attemptId:state.attemptId,position:state.avatar.position,
        active:state.emitter.active,rescued:state.worker.rescued,outcome:state.outcome,hud:['device','last-action','mission'].map(id=>document.getElementById(id).textContent),
        events:window.__gameTest.getEvents(after)};
    },record.events.at(-1)?.sequence??-1);
    s.wallISO=stamp(); if(phase)s.phase=phase;
    for(const e of events){assert.equal(e.sequence,record.events.length);assert.notEqual(e.type,'scenario_loaded');record.events.push({...e,observedBrowserMs:s.browserMs,observedWallISO:s.wallISO});}
    record.samples.push(s);return s;
  };
  async function until(pred,phase,key) {
    const end=performance.now()+12000;
    if(key)await page.keyboard.down(key);
    try {for(;;){const s=await sample(phase);if(pred(s))return s;assert.ok(performance.now()<end,`Timed out at ${phase}: ${JSON.stringify(s)}`);await delay(real?22:32);}}
    finally {if(key)await page.keyboard.up(key);}
  }
  async function walk(axis,target,phase,tol=.055){
    const initial=await sample();const diff=target-initial.position[axis];if(Math.abs(diff)<=tol)return initial;
    const key=axis===0?(diff<0?'a':'d'):(diff<0?'w':'s');
    const s=await until(s=>s.outcome!=='none'||(target-s.position[axis])*Math.sign(diff)<=tol,phase,key);
    assert.notEqual(s.outcome,'failure',phase);return s;
  }
  const press=async(key,phase)=>{await page.keyboard.press(key);await delay(real?60:32);return sample(phase);};
  return {page,record,delay,sample,until,walk,press};
}
const event=(rec,id,type,accept=()=>true)=>rec.events.find(e=>e.attemptId===id&&e.type===type&&accept(e.data));
async function cycleHit(t,observe=async()=>{}) {
  const first=await t.sample('before-deviation');assert.ok(first.active&&!first.rescued&&first.outcome==='none');
  // A real pulse can land during the outward key hold, before the waypoint.
  // This is the intended deviation, not a movement-controller failure.
  await t.until(s=>s.position[2]>=2.02||s.outcome==='failure','leave-protection','s');await observe('exposed');
  const fail=await t.until(s=>s.outcome==='failure','wait-for-hit');await observe('hit');
  const hit=event(t.record,first.attemptId,'shot_resolved',d=>d.hit==='avatar'&&d.source==='emitter');
  const lost=event(t.record,first.attemptId,'outcome_changed',d=>d.outcome==='failure'&&d.cause==='pulse');
  assert.ok(hit&&lost&&lost.sequence>hit.sequence&&lost.tick===hit.tick&&fail.tick===lost.tick);
  const reset=await t.press('r','reset');const restarted=event(t.record,reset.attemptId,'attempt_restarted');
  assert.ok(restarted&&reset.attemptId===first.attemptId+1&&reset.active&&!reset.rescued&&reset.outcome==='none'&&gap(reset.position,route.start)<.01);
  await observe('reset');await t.walk(0,-2.18,'restored-control');
  return {failedAttempt:first.attemptId,newAttempt:reset.attemptId,hit:hit.sequence,restart:restarted.sequence,observedWallISO:reset.wallISO};
}
async function journey(t,{locked=false,observe=async()=>{}}={}) {
  const start=await t.sample('journey-start'), id=start.attemptId;
  const target=start.tick-start.tick%90+90;
  await t.until(s=>s.tick>=target-6,'before-cover-pulse');await observe('before-pulse');
  await t.until(s=>s.tick>=target,'wait-for-cover');await observe('pulse-blocked');
  assert.ok(event(t.record,id,'shot_resolved',d=>d.hit==='cover'&&d.source==='emitter'));
  await t.walk(0,-1.45,'approach-switch');await observe('before-disable');
  const disabled=await t.press('e','disable');const off=event(t.record,id,'emitter_changed',d=>d.active===false);
  assert.ok(off&&!disabled.active);await observe('disabled');
  await t.until(s=>s.tick>=off.tick+90,'verify-next-period');await observe('after-full-period');
  assert.ok(!t.record.events.some(e=>e.attemptId===id&&e.sequence>off.sequence&&e.type==='shot_resolved'));
  await t.walk(2,-1.58,'cross-1');await t.walk(0,1.12,'cross-2');await observe('crossing');
  if(locked){await t.walk(0,4.5,'unrescued-exit');const s=await t.sample('at-exit-without-worker');
    assert.ok(gap(s.position,route.exit)<.42&&!s.active&&!s.rescued&&s.outcome==='none'&&!event(t.record,id,'outcome_changed'));await observe('exit-denied');}
  await t.walk(0,3.35,'toward-worker');await t.walk(2,.06,'reach-worker');await observe('before-rescue');
  const rescued=await t.press('e','rescue');const saved=event(t.record,id,'rescue_changed',d=>d.rescued);
  assert.ok(saved&&saved.sequence>off.sequence&&rescued.rescued);await observe('rescued');
  await t.walk(2,-1.56,'return-to-exit');await observe('before-exit');await t.walk(0,4.5,'enter-exit');
  const end=await t.sample('won');const won=event(t.record,id,'outcome_changed',d=>d.outcome==='victory'&&d.cause==='exit');
  assert.ok(won&&won.sequence>saved.sequence&&end.outcome==='victory'&&end.attemptId===id&&gap(end.position,route.exit)<.42);
  await observe('victory');return {attemptId:id,off:off.sequence,rescue:saved.sequence,win:won.sequence,winTick:won.tick};
}

async function soakRun(cfg,out) {
  const folder=join(out,'soak-real');await mkdir(folder,{recursive:true});
  const artifactVersion=await artifactDigest(cfg.gameDir);
  const server=await serveReference(0,cfg.gameDir);let b,t,start,entry,issue=null,finalWin=null,postWinR=null;
  const checks=[], resets=[];let measured=0;
  function receipt(done=false) {
    return {id:'P06',artifactVersion,gatePath:cfg.gatePath,gameDir:cfg.gameDir,urlPath:cfg.urlPath,budgetMs:600000,startedAt:entry?.wallISO,elapsedMs:measured,browserPages:t?1:0,clock:'real',
      normal:0,recoveries:[finalWin?1:0,0],recoveryClasses:['pulse hit -> R -> complete','independent nonterminal deviation -> complete'],
      status:done&&!issue&&measured>=600000?'completed':'unknown',
      detail:finalWin?'One terminal victory on a retry; R does not restart after victory. No additional fresh rounds without prohibited navigation. No independently completed second deviation class.':issue?'See separated issue.':'In progress; a reset alone is not a completed journey.',
      accounting:'Disjoint completed rounds; a retry win is not also a fresh normal win. Clock completion does not mean repetition quotas were met.',
      checks,resets,finalWin,postWinR,issue};
  }
  async function monitorUntil(ms) {
    while(performance.now()-start<ms){await sleep(Math.min(4000,Math.max(1,ms-(performance.now()-start))));const s=await t.sample('same-page-heartbeat');
      assert.equal(s.timeOrigin,entry.timeOrigin);assert.equal(t.record.navigations.length,1);
      checks.push({wallISO:s.wallISO,browserMs:s.browserMs,attemptId:s.attemptId,tick:s.tick,outcome:s.outcome});
      measured=Math.floor(performance.now()-start);await save(join(folder,'progress.json'),receipt());}
  }
  try {
    b=await browser();t=await session(b,server,true,'real-soak',690);entry=await t.sample('normal-entry');start=performance.now();
    assert.ok(entry.attemptId===0&&entry.outcome==='none'&&entry.active&&!entry.rescued&&gap(entry.position,route.start)<.01);
    await save(join(folder,'progress.json'),receipt());
    // Keep the game clock active, not parked at the victory screen for ten minutes.
    // Space the hits out; each cycle observes native R, restored state and movement.
    for(let i=0;i<10;i++){
      await monitorUntil(i*55000+8000);resets.push(await cycleHit(t));
      await t.walk(0,-2.55,'back-to-start');
    }
    await monitorUntil(574000); finalWin=await journey(t);
    const before=await t.sample('before-postvictory-R');await t.press('r','postvictory-R');await t.delay(300);
    const after=await t.sample('after-postvictory-R');
    assert.equal(after.outcome,'victory');assert.equal(after.attemptId,before.attemptId);assert.equal(after.tick,before.tick);
    postWinR={before,after};await monitorUntil(600000);
    assert.equal(t.record.navigations.length,1);assert.ok(t.record.inputs.length&&t.record.inputs.every(e=>e.trusted));
    assert.deepEqual(t.record.pageErrors,[]);await t.page.screenshot({path:join(folder,'end.png')});
  }catch(e){issue={type:e.code==='ERR_ASSERTION'?'observer-assertion / attribution not established':'tool-or-runtime',message:String(e),wallISO:stamp()};
    if(t)await t.page.screenshot({path:join(folder,'issue.png'),timeout:3000}).catch(()=>{});
  }finally{
    measured=start?Math.floor(performance.now()-start):0;
    if(t)await save(join(folder,'trace.json'),t.record);
    await save(join(folder,'result.json'),receipt(true));await b?.close();await server.close();
  }
  return receipt(true);
}
if(process.argv[1] && resolve(process.argv[1])===self && process.argv[2]==='soak'){
  const out=dst(process.argv[3]);const r=await soakRun(await prepare('P06',out),out);console.log(JSON.stringify({status:r.status,elapsedMs:r.elapsedMs,detail:r.detail,issue:r.issue}));
}

async function captures(cfg,out,version) {
  const dir=await mkdtemp(join(out,'captures-')),frames=[],runs=[];
  const server=await serveReference(0,cfg.gameDir);let b;
  try {
    b=await browser();
    for(const caseId of ['finish_rescue','retry_rescue','locked_exit_without_worker','rescue_while_armed']) {
      const t=await session(b,server,false,caseId);const rec=t.record;rec.frames=[];
      const take=async(phase,kind,series)=>{
        const before=await t.sample(phase),i=String(frames.length+1).padStart(3,'0');
        const file=join(dir,`${i}-${caseId}-${phase}-a${before.attemptId}-t${before.tick}.png`);
        const bytes=await t.page.screenshot({path:file,timeout:15000});const after=await t.sample();
        assert.deepEqual([after.attemptId,after.tick,after.browserMs],[before.attemptId,before.tick,before.browserMs],'Clock moved across screenshot');
        const f={file,phase,caseId,kind,tick:before.tick,attemptId:before.attemptId,...(series?{series}:{}),browserMs:before.browserMs,
          capturedWallISO:[before.wallISO,after.wallISO],sha256:digest(bytes)};
        frames.push(f);rec.frames.push({...f,position:before.position,hud:before.hud,lastObservedSequence:rec.events.at(-1)?.sequence??null});
        return before;
      };
      try {
        const initial=await t.sample('start');assert.ok(initial.attemptId===0&&initial.active&&!initial.rescued&&gap(initial.position,route.start)<.01);
        if(caseId==='finish_rescue')await take('normal-entry','entry');
        if(caseId==='rescue_while_armed'){
          await t.walk(0,-.35,'prepare');await t.walk(2,-.82,'prepare');const initial=await t.sample();
          await t.until(s=>s.tick>=initial.tick-initial.tick%90+90,'protected-pulse');
          await t.walk(2,-1.15,'walk');await t.walk(0,.45,'walk');await t.page.keyboard.down('d');
          try{await t.walk(2,.06,'approach-worker-while-active');}finally{await t.page.keyboard.up('d');}
          await t.walk(0,3.1,'reach-worker-while-active');const a=await take('armed-worker-before-E','contrast');
          const z=await t.press('e','try-rescue-while-armed');await take('armed-worker-after-E','contrast');
          assert.ok(gap(a.position,[3.4,0,.06])<.6 && a.active&&!a.rescued&&z.active&&!z.rescued&&z.outcome==='none'&&z.tick>a.tick);
          assert.ok(!event(rec,0,'rescue_changed'));rec.result={verified:true,nearWorker:true,denied:true};
        }else{
          if(caseId==='retry_rescue')rec.reset=await cycleHit(t,phase=>take(`retry-${phase}`,'contrast'));
          const observe=async phase=>{
            if(caseId==='finish_rescue') {
              const series='normal-cutoff-and-following-period';
              if(phase==='before-pulse'){
                await take('before-protected-pulse','contrast');await take('pre-pulse','motion',series);await t.delay(48);await take('pre-pulse-later','motion',series);
              }else if(phase==='pulse-blocked'){
                await take('protected-pulse-armed','scene');await take('protected-versus-disabled','contrast');await take('pulse-at-barrier','motion',series);
                await t.page.keyboard.down('d');try{
                  for(let j=1;j<=12;j++){await t.delay(48);const s=await take(`approach-${j}`,'motion',series);if(s.position[0]>=-1.51)break;}
                }finally{await t.page.keyboard.up('d');}
              }else if(phase==='before-disable')await take('switch-before-E','contrast');
              else if(phase==='disabled'){
                await take('switch-after-E','contrast');await take('cutoff','motion',series);
                const off=event(rec,0,'emitter_changed');
                for(let j=1;j<=40;j++){await t.delay(64);const s=await take(`post-cutoff-${j}`,'motion',series);if(s.tick>=off.tick+90)break;}
              }else if(phase==='after-full-period')await take('quiet-period-ended','contrast');
              else if(phase==='before-rescue') {await take('worker-approached','scene');await take('worker-before-E','contrast');}
              else if(phase==='rescued')await take('worker-after-E','contrast');
              else if(phase==='victory')await take('normal-exit-reached','scene');
            }else if(caseId==='retry_rescue'&&['pulse-blocked','disabled','rescued','victory'].includes(phase))await take(`retry-${phase}`,'contrast');
            else if(caseId==='locked_exit_without_worker'&&['exit-denied','rescued','victory'].includes(phase))await take(`detour-${phase}`,'contrast');
          };
          const result=await journey(t,{locked:caseId==='locked_exit_without_worker',observe});
          rec.result={verified:true,...result};
        }
        assert.deepEqual(rec.pageErrors,[]);assert.deepEqual(rec.resourceErrors,[]);assert.equal(rec.navigations.length,1);
        assert.ok(rec.inputs.length>=2&&rec.inputs.every(e=>e.trusted));
        runs.push({caseId,trace:join(dir,caseId+'.json'),result:rec.result});
      }catch(e){rec.issue=String(e);throw e;}
      finally{await save(join(dir,caseId+'.json'),rec);await t.page.close();}
    }
  }finally{await b?.close();await server.close();}
  const motion=frames.filter(f=>f.kind==='motion');assert.ok(motion.length>=20&&new Set(motion.map(f=>f.sha256)).size>=6);
  for(let i=1;i<motion.length;i++)assert.ok(motion[i].tick>motion[i-1].tick&&motion[i].tick-motion[i-1].tick<=6,`motion gap ${motion[i-1].tick}..${motion[i].tick}`);
  const index=join(dir,'index.json');await save(index,{id:'P06',artifactVersion:version,runs,frames,clock:'controlled Playwright rAF; wall ISO brackets are host capture times, browserMs are measured controlled-clock times. Events carry native game ticks; observedBrowserMs is first observation, not an exact event timestamp.'});return {index,frames};
}
const unknown=detail=>({elapsedMs:0,browserPages:0,clock:'real',normal:0,recoveries:[0,0],status:'unknown',detail});
// Additive API for independent scripted builds; original CLI and defaults unchanged.
export {stage,prepareStaged,verifyGate,browser,session,journey,cycleHit,captures,save};
async function soakReceipt(cfg,out,artifactVersion) {
  const dir=join(out,'soak-real'),progress=join(dir,'progress.json'),result=join(dir,'result.json');
  let raw;
  if(existsSync(progress)){
    const early=await json(progress),end=performance.now()+680000;
    for(const [key,value] of Object.entries({id:'P06',artifactVersion,...Object.fromEntries(['gameDir','urlPath','gatePath'].map(k=>[k,cfg[k]]))}))assert.equal(early[key],value);
    while(!existsSync(result)&&performance.now()<end)await sleep(2000);
    if(!existsSync(result))return unknown('No final build-matched soak receipt. Do not infer success from time waited.');
    raw=await json(result);assert.equal(raw.startedAt,early.startedAt);
  }else raw=await soakRun(cfg,out);
  assert.equal(raw.artifactVersion,artifactVersion);assert.equal(raw.id,'P06');
  const {elapsedMs,browserPages,clock,normal,recoveries}=raw;
  if(raw.issue)return {elapsedMs,browserPages,clock,normal,recoveries,status:'unknown',detail:`Incomplete; ${raw.issue.type}: ${raw.issue.message}. See ${result}.`};
  const tr=await json(join(dir,'trace.json')),a=tr.samples[0],z=tr.samples.at(-1);
  assert.equal(tr.navigations.length,1);assert.equal(raw.browserPages,1);assert.equal(tr.clock,'real');
  assert.ok(tr.samples.every(s=>s.timeOrigin===a.timeOrigin));assert.ok(tr.inputs.length&&tr.inputs.every(e=>e.trusted));
  assert.deepEqual(tr.pageErrors,[]);assert.deepEqual(tr.resourceErrors,[]);assert.ok(!tr.events.some(e=>e.type==='scenario_loaded'));
  const wins=tr.events.filter(e=>e.type==='outcome_changed'&&e.data.outcome==='victory');assert.equal(wins.length,1);
  assert.equal(raw.finalWin.win,wins[0].sequence);assert.equal(raw.resets.length,10);
  for(const r of raw.resets){const hit=tr.events[r.hit],reset=tr.events[r.restart];assert.equal(hit.data.hit,'avatar');assert.equal(reset.type,'attempt_restarted');assert.equal(hit.attemptId+1,reset.attemptId);}
  assert.ok(tr.inputs.some(e=>e.type==='keydown'&&e.code==='KeyR'&&e.attemptId===wins[0].attemptId&&e.tick===wins[0].tick));
  const browserSpan=z.browserMs-a.browserMs;assert.ok(elapsedMs>=600000&&browserSpan>=600000&&raw.status==='completed');
  assert.deepEqual([normal,...recoveries],[0,1,0]);
  return {elapsedMs,browserPages,clock,normal,recoveries,status:'unknown',detail:`600s observation completed (${browserSpan.toFixed(1)} ms on the same browser clock). Ten pulse-hit/R resets; only the last was followed by a win. Native R after victory left attempt/outcome/tick unchanged. Round quotas cannot be verified; no reload or selected scenarios. Recovery counts are disjoint: hit/R/finish, independently completed nonterminal deviation. Empty second class is not a tool failure.`};
}
export async function exercise(id,cfg,out=home) {
  out=dst(out);const expected=await prepare(id,out);for(const k of ['gameDir','gatePath','urlPath'])assert.equal(cfg[k],expected[k],k);
  const gate=await verifyGate(cfg.gatePath,cfg.gameDir),artifactVersion=gate.artifactVersion;
  const sourceDigest=await artifactDigest(source);const calibration=await readJson('experiments/line-of-fire-001/calibration.json');
  assert.equal(calibration.runs.chrome.find(r=>r.runId===id).artifactVersion,sourceDigest+'/'+id);
  const file=join(out,'evidence.json');const data={id,artifactVersion,gameDir:cfg.gameDir,gatePath:cfg.gatePath,urlPath:cfg.urlPath,
    frames:[],source:{designation:'repository reference; not a generated submission',directory:source,referenceDigest:sourceDigest},
    soak:unknown('Measuring a real same-page run.'),soakTracePath:join(out,'soak-real/trace.json'),notes:[
      'P06 repository reference (Signal Range). Gate, captures and soak serve the same staged tree: unmodified reference files plus verbatim shared style and local Three.js dependencies. The stage digest therefore differs from the source-only calibration digest.',
      'Scripted evidence only: no model choice, continuation, judge or API calls. The player-facing goal contains no route; the original on-screen objective is part of the artifact and was not removed.',
      'No scenario loader, reload or game state writes. The armed-worker negative is reached from normal entry by native motion; earlier protected pulses are allowed (not the pre-first-pulse local fixture). Both full journeys use only native keys and read-only observations.',
      'A frame tick and browserMs are checked on both sides of the screenshot. Host wall times are separate. Game events are identified by tick/attempt/sequence; observedBrowserMs is an observation bound. Identical quiet frames alone do not establish suppression; look at the advancing tick and event log.',
      'Only full wins are counted in soak.normal/recoveries, not resets, checkpoints, deterministic separate-page wins or idle time. The dev pilot under soak/ was stopped by the operator; only soak-real/ is scored.'
    ]};
  await save(file,data);
  const pending=soakReceipt(cfg,out,artifactVersion).then(summary=>({summary}),e=>({error:String(e)}));
  let failure;
  try{const c=await captures(cfg,out,artifactVersion);data.frames=c.frames;data.routeTracePath=c.index;await save(file,data);console.log('Controlled evidence ready:',file,c.frames.length,'frames');}
  catch(e){failure=e;data.notes.push('Deterministic evidence/tool issue: '+String(e));await save(file,data);console.error(e);}
  const r=await pending;data.soak=r.summary??unknown(`Soak receipt/validation issue: ${r.error}`);
  await verifyGate(cfg.gatePath,cfg.gameDir);await save(file,data);if(failure)throw failure;if(r.error)throw Error(r.error);return data;
}
if(process.argv[1] && resolve(process.argv[1])===self && process.argv[2]==='exercise'){
  const out=dst(process.argv[3]),result=await exercise('P06',await prepare('P06',out),out);
  console.log(JSON.stringify({file:join(out,'evidence.json'),frames:result.frames.length,soak:result.soak}));
}

// Offline verification: never opens a browser or calls a model. Recomputes file
// digests and joins each photograph to its document, episode and event log.
if(process.argv[1] && resolve(process.argv[1])===self && process.argv[2]==='verify'){
  const out=dst(process.argv[3]),data=await json(join(out,'evidence.json'));
  const gate=await verifyGate(data.gatePath,data.gameDir);assert.equal(gate.artifactVersion,data.artifactVersion);
  const index=await json(data.routeTracePath);assert.equal(index.artifactVersion,data.artifactVersion);assert.deepEqual(index.frames,data.frames);
  const rounds=[];
  for(const r of index.runs){
    const tr=await json(r.trace);assert.equal(tr.label,r.caseId);assert.equal(tr.navigations.length,1);
    assert.equal(new URL(tr.navigations[0].url).search,'?task=P06');assert.equal(tr.samples[0].attemptId,0);
    assert.ok(tr.inputs.length&&tr.inputs.every(e=>e.trusted));assert.deepEqual(tr.pageErrors,[]);assert.deepEqual(tr.resourceErrors,[]);
    assert.ok(r.result.verified);assert.deepEqual(tr.result,r.result);assert.ok(!tr.events.some(e=>e.type==='scenario_loaded'));
    assert.deepEqual(tr.frames.map(f=>f.file),data.frames.filter(f=>f.caseId===r.caseId).map(f=>f.file));
    for(const f of tr.frames){const main=data.frames.find(v=>v.file===f.file);assert.equal(main.sha256,digest(await readFile(f.file)));assert.equal(main.sha256,f.sha256);
      assert.ok(tr.samples.some(s=>s.attemptId===f.attemptId&&s.tick===f.tick&&s.browserMs===f.browserMs&&s.wallISO===f.capturedWallISO[0]));}
    rounds.push({caseId:r.caseId,verified:r.result.verified,inputs:tr.inputs.length,frames:tr.frames.length,events:tr.events,
      ...(r.caseId==='finish_rescue'?{cutoffTick:tr.events[r.result.off].tick,confirmedQuietThroughTick:tr.frames.find(f=>f.phase==='quiet-period-ended').tick}:{})});
  }
  const clip=data.frames.filter(f=>f.kind==='motion'),steps=clip.slice(1).map((f,i)=>f.tick-clip[i].tick);
  assert.ok(steps.every(n=>n>=1&&n<=6));const motion={count:clip.length,firstTick:clip[0].tick,lastTick:clip.at(-1).tick,steps:[...new Set(steps)],distinctPNGs:new Set(clip.map(f=>f.sha256)).size};
  assert.ok(existsSync(join(out,'soak-real/result.json')),'Real run not finalized; do not audit early.');
  const s=await soakReceipt(data,out,data.artifactVersion);assert.deepEqual(data.soak,s);
  const receipt={id:'P06',source:data.source,artifactVersion:data.artifactVersion,gatePassed:gate.cases.length,rounds,motion,soak:s};
  await save(join(out,'audit.json'),receipt);console.log(JSON.stringify({audit:join(out,'audit.json'),motion,soak:s}));
}
