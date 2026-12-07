// P01 Relay Vault / P02 Interlock. Only prepare() metadata is player-facing.
// From PWB: node scripts/experience/plates.mjs exercise P01 P02
// Optional: start 'soak P01 P02' first; exercise joins its per-game receipt.
// 'audit P01 P02' verifies the published receipt, including original frame bytes.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, writeFile, rename, readdir, symlink, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { artifactDigest, digest, validateReport } from '../browser-evaluation.mjs';
import { serveReference } from '../server.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const output = join(root, 'runs/pwb-exp-dec06/plates');
const base = id => join(root, 'baselines', id.toLowerCase(), 'codex-001');
const json = async p => JSON.parse(await readFile(p, 'utf8'));
const localEnv=()=>Object.fromEntries(['PATH','HOME','USER','LOGNAME','LANG','TMPDIR','SystemRoot','CHROME_PATH'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
async function save(p, obj) {
  const tmp = p + '.' + process.pid + '.tmp';
  await writeFile(tmp, JSON.stringify(obj, null, 2) + '\n');
  await rename(tmp, p);
}
async function currentP01(out,gameDir,archiveGate,version){
  const gateDir=resolve(out,'official-gate'),target=join(gateDir,'report.json');
  const required=(await json(join(root,'pilot/evaluator/P01.json'))).cases.filter(c=>['prerequisite','functional','journey'].includes(c.stage)).map(c=>c.id);
  async function verify(p){
    const g=await json(p);validateReport(g);assert.equal(g.recordKind,'run');assert.equal(g.taskId,'P01');
    assert.equal(g.artifactVersion,version);assert.equal(g.profile,'C');assert.equal(g.summary.strictTaskSuccess,true);
    for(const k of required)assert.equal(g.cases.find(c=>c.caseId===k)?.status,'pass',k);
    for(const e of g.evidence)assert.equal(digest(await readFile(join(dirname(p),e.storagePath))),e.contentDigest,e.id);
  }
  if(!existsSync(target)){
    const cwd=await mkdtemp(resolve(out,'qualification-')),links=[];
    try{
      // The unmodified evaluator hashes source paths relative to its cwd and creates runs/ there.
      // Keep its full output here; temporary links expose only the immutable inputs it reads.
      for(const n of ['scripts','pilot','package-lock.json']){await symlink(join(root,n),join(cwd,n));links.push(join(cwd,n));}
      const original=join(base('P01'),'replay.json'),replayPath=join(cwd,'replay.json');
      const replay={...await json(original),lowerExitWaypoints:[[-2.1,5.83],[-2.1,-2]],lowerExitOutcome:'failure'};
      await save(replayPath,replay);
      const args=[join(root,'scripts/evaluate-p01.mjs'),'--task=P01','--profile=C','--clock=virtual',`--submission=${gameDir}`,`--replay=${replayPath}`];
      let log;
      try{log=await promisify(execFile)(process.execPath,args,{cwd,env:localEnv(),maxBuffer:4*1024*1024,timeout:180000});}
      catch(e){await writeFile(join(cwd,'evaluator.log'),(e.stdout??'')+'\n'+(e.stderr??'')+'\n'+String(e));throw e;}
      await writeFile(join(cwd,'evaluator.log'),log.stdout+'\n'+log.stderr);
      const folders=await readdir(join(cwd,'runs'));assert.equal(folders.length,1);
      const src=join(cwd,'runs',folders[0],'submission'),p=join(src,'report.json');await verify(p);
      await save(join(src,'provenance.json'),{taskId:'P01',artifactVersion:version,originalGate:archiveGate,originalGateSha256:digest(await readFile(archiveGate)),
        officialReportSha256:digest(await readFile(p)),originalReplay:original,replayPath,replaySha256:digest(await readFile(replayPath)),
        command:[process.execPath,...args],log:join(cwd,'evaluator.log'),required,
        review:'Only replay additions: lowerExitWaypoints and lowerExitOutcome. The west-side lower floor ends before the upper exit projection. The official case starts at default entry and drives native keys through that boundary.'});
      try{await rename(src,gateDir);}catch(e){if(!['ENOTEMPTY','EEXIST'].includes(e.code))throw e;}
    }finally{for(const p of links)await unlink(p);}
  }
  await verify(target);return target;
}
export async function prepare(id, out) {
  assert(['P01','P02'].includes(id), 'Unknown plate playthrough');
  const gameDir = resolve(out, 'game'), archived = join(base(id),'evidence/report.json'),gatePath=archived;
  const gate = await json(gatePath), generation = await json(join(base(id),'generation.json'));
  validateReport(gate);
  assert.equal(gate.taskId,id); assert.equal(generation.taskId,id);
  assert.equal(gate.recordKind,'run');
  assert.equal(gate.summary.strictTaskSuccess,true);
  assert.deepEqual(gate.summary.journeys,{passed:2,planned:2});
  for(const k of ['launch','probe','single_plate','release_before_threshold','unlock_at_threshold','closed_collision','open_collision','finish','recover_and_finish'])
    assert.equal(gate.cases.find(c=>c.caseId===k)?.status,'pass',k);
  assert.equal(digest(await readFile(gatePath)), (await json(join(base(id),'visual-review.json'))).runReportDigest);
  for (const e of gate.evidence) assert.equal(digest(await readFile(join(dirname(gatePath), e.storagePath))), e.contentDigest, e.storagePath);
  await mkdir(gameDir,{recursive:true});
  for (const [name,hash] of Object.entries({...generation.generatedFiles,...generation.inputDigests})) {
    const source = generation.generatedFiles[name] ? join(base(id),'game',name) : name.endsWith('.json') ?
      join(root,'pilot/builder',name) : join(root,'node_modules/three', name === 'LICENSE' ? name : join('build',name));
    let data = await readFile(source);
    // The two public task JSON files were staged from a Windows checkout at generation time.
    if (name === id+'.json' && digest(data) !== hash) data = Buffer.from(data.toString().replace(/\r?\n/g,'\r\n'));
    assert.equal(digest(data),hash,name);
    const dest = join(gameDir,name);
    try { await writeFile(dest,data,{flag:'wx'}); } catch(e) { if(e.code !== 'EEXIST') throw e; assert.equal(digest(await readFile(dest)),hash,dest); }
  }
  assert.equal(await artifactDigest(gameDir),gate.artifactVersion,'The staged tree differs from the scored freeze');
  const effectiveGate=id==='P01'?await currentP01(out,gameDir,archived,gate.artifactVersion):archived;
  return {gameDir, urlPath:'/', gatePath:effectiveGate, playGoal:'Power the relay and reach the exit.',
    controls:'W/A/S/D to move and push; R to retry after a terminal result.',
    actorPosition:'avatar.position', interactKeys:[], restartKey:'r'};
}

const self = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (self && process.argv[2] === 'prepare') {
  for (const id of process.argv.slice(3)) console.log(id,await prepare(id,join(output,id)));
}

async function browserForPlates() {
  const executablePath = process.env.CHROME_PATH || ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome','/usr/bin/chromium',chromium.executablePath()].find(existsSync);
  assert(executablePath, 'Set CHROME_PATH to an installed browser');
  const env=localEnv();
  return chromium.launch({executablePath,headless:true,env,args:['--disable-background-networking','--disable-sync',
    '--disable-background-timer-throttling','--disable-renderer-backgrounding',
    ...(process.platform === 'darwin' ? ['--use-angle=metal','--enable-gpu'] : ['--use-angle=swiftshader','--enable-unsafe-swiftshader'])]});
}
const elapsed = start => Math.round(performance.now()-start);
const sleep = n => new Promise(r=>setTimeout(r,n));
const sample = p => p.evaluate(()=>window.__gameTest.getSnapshot());
const events = (p,seq=-1) => p.evaluate(seq=>window.__gameTest.getEvents(seq),seq);
async function enter(browser,url,virtual) {
  const page = await browser.newPage({viewport:{width:1040,height:740},deviceScaleFactor:1});
  const issues=[];
  page.on('crash',()=>issues.push('page crashed')); page.on('pageerror',e=>issues.push(String(e)));
  let loads=0;
  page.on('framenavigated',f=>{if(f===page.mainFrame()) loads++;});
  await page.route('**/*',r=>new URL(r.request().url()).origin === new URL(url).origin ? r.continue():r.abort());
  if(virtual){await page.clock.install({time:new Date('2020-01-01T00:00:00Z')}); await page.clock.pauseAt(new Date('2020-01-01T00:00:10Z'));}
  await page.addInitScript(()=>{
    window.__plateInputLog=[];
    for(const type of ['keydown','keyup']) window.addEventListener(type,e=>{
      const s=window.__gameTest?.getSnapshot(); window.__plateInputLog.push({code:e.code,type,trusted:e.isTrusted,
        attemptId:s?.attemptId,tick:s?.tick,browserMs:performance.now()});
    },true);
  });
  await page.goto(url,{waitUntil:'load'});
  if(virtual) await page.clock.runFor(34);
  assert(await page.locator('canvas').isVisible(),'Missing rendered playfield');
  const initial=await sample(page);
  assert.equal(initial.attemptId,0); assert.equal(initial.outcome,'none');
  return {page,initial,virtual,issues,check:()=>{assert.equal(loads,1,'Unexpected navigation'); assert.deepEqual(issues,[]);}};
}

// One reviewed native route. All decisions read the public observer; no state or game clock writes.
// Clock.runFor is used only on a dedicated deterministic page, never on a soak page.
async function journey(id,session,route,kind,record,shot) {
  const {page,virtual,initial} = session;
  const {tolerance,gatePlane:{axis:gateAxis,direction:gSign,position:plane}}=route;
  const pause = ms => virtual ? page.clock.runFor(ms) : sleep(ms);
  const states=record.landmarks=[], cross=[];
  const mark=async(label,style='scene',series)=>{
    const state=await sample(page); states.push({label,...state});
    if(shot) await shot(label,state,style,series);
    return state;
  };
  const until=async(fn,label,key,limit=9000,poll=virtual?32:17,observe)=>{
    const since=performance.now(); let s;
    if(key) await page.keyboard.down(key);
    try {
      for(let i=0;i<1000;i++){
        s=await sample(page); session.check();
        if(observe) await observe(s);
        if(fn(s)) return s;
        assert(s.outcome==='none' && performance.now()-since<limit,`${label}: ${JSON.stringify(s)}`);
        await pause(poll);
      }
      throw Error('Poll budget: '+label);
    } finally {if(key) await page.keyboard.up(key);}
  };
  const go=async([x,z],observe)=>{
    for(const [axis,target,minus,plus] of [[0,x,'a','d'],[2,z,'w','s']]){
      const s=await sample(page), gap=target-s.avatar.position[axis],sign=Math.sign(gap);
      if(Math.abs(gap)<=tolerance || s.outcome!=='none') continue;
      await until(s=>s.outcome!=='none'||(target-s.avatar.position[axis])*sign<=tolerance/2,
        `go ${axis}=${target}`,sign<0?minus:plus,9000,undefined,observe);
    }
  };
  const restart=async()=>{
    const last=await sample(page); assert(['failure','victory'].includes(last.outcome));
    await page.keyboard.press('r'); const s=await sample(page);
    assert.equal(s.attemptId,last.attemptId+1); assert.equal(s.outcome,'none');
    for(const k of ['box','avatar']) assert.deepEqual(s[k],initial[k]);
    assert.deepEqual(s.plates,initial.plates); assert.deepEqual(s.door,initial.door);
    assert.equal(s.dualActiveSinceTick,null); assert.equal(s.goalCrossed,false);
    const ev=(await events(page)).find(e=>e.attemptId===s.attemptId && e.type==='attempt_restarted');
    assert(ev && ev.tick===0 && ev.data.scenario===null && ev.data.previousAttemptId===last.attemptId);
    // A terminal tick does not advance; run one frame after R to show the actual new frame.
    if(virtual) await pause(17);
    await mark(last.outcome==='failure'?'restarted-after-failure':'new-attempt','contrast');
  };
  const entry=await sample(page),firstSeq=(await events(page)).at(-1)?.sequence??-1;
  const inputsStart=await page.evaluate(()=>window.__plateInputLog.length);
  if(entry.outcome==='victory') await restart();
  await mark('entry','entry');
  if(kind==='fall-and-recover'){
    const fallStart=await sample(page);
    let previous=-Infinity;
    const hazardFilm = virtual && shot ? async s=>{
      if(s.tick>=previous+4){previous=s.tick;await shot('hazard-approach',s,'motion','hazard');}
    }:undefined;
    await go(route.fall,hazardFilm);
    const failed=await until(s=>s.outcome==='failure','fall',null,5000,virtual?32:22,hazardFilm);
    assert.equal(failed.attemptId,fallStart.attemptId); assert.equal(failed.goalCrossed,false);
    assert((await events(page,firstSeq)).some(e=>e.attemptId===failed.attemptId&&e.type==='outcome_changed'&&e.data.outcome==='failure'));
    if(id==='P01')assert(failed.avatar.position[1]<0 && failed.avatar.supportSurface===null);
    else assert((await events(page,firstSeq)).some(e=>e.attemptId===failed.attemptId&&e.data.objectId==='pit'&&e.tick===failed.tick));
    await mark('failure','contrast');await restart();
  }
  const start=await sample(page),t=route.crateTarget;
  assert.equal(start.outcome,'none');
  await until(s=>(s.box.position[t.axis]-t.value)*t.direction>=0,'push onto A',route.pushKey);
  assert((await mark('box-on-A')).plates.A.active);
  for(const [i,w] of route.rampWaypoints.entries()){await go(w); await mark(`approach-B-${i+1}`);}
  await go(route.plate); const b=await mark('both-plates');
  assert(b.plates.A.active && b.plates.B.active && !b.door.unlocked);
  if(id==='P01')assert(b.avatar.position[1]>=route.upperHeight-.06 && b.avatar.position[1]>b.box.position[1]+.25);
  if(kind==='short-hold-and-recover'){
    await until(s=>s.tick>=b.dualActiveSinceTick+42,'short hold');
    let prevRelease=-Infinity;
    await go(route.release,shot ? async s=>{if(s.tick>=prevRelease+3){prevRelease=s.tick;await shot('leave-before-threshold',s,'motion','release');}}:undefined); const off=await mark('early-release','contrast');
    assert(off.plates.A.active && !off.plates.B.active && off.dualActiveSinceTick===null && !off.door.unlocked && off.tick<b.dualActiveSinceTick+120);
    await go(route.plate); const back=await mark('recontact','contrast');
    assert(back.plates.B.active && back.dualActiveSinceTick>off.tick && !back.door.unlocked);
  }
  const since=(await sample(page)).dualActiveSinceTick;
  let prev=-Infinity;
  await until(s=>s.door.passable,'wait for passage',null,9000,virtual?16:42,
    shot && virtual ? async s=>{if(s.tick>=since+110 && s.tick>=prev+2){prev=s.tick;await shot('gate-change',s,'motion','gate-change');}}:undefined);
  const open=await mark('passable','contrast');
  const past=s=>(s.avatar.position[gateAxis]-plane)*gSign>0;
  assert(!past(open) && open.door.passable && !open.goalCrossed);cross.push(open);
  await go(route.gateBefore,s=>cross.push(s));const near=await mark('gate-approach');cross.push(near);
  // Real input may carry the avatar past the waypoint before key-up under CPU contention.
  // Verify the continuous crossing starting at the observed open gate, not a presumed stopping point.
  prev=-Infinity;
  await go(route.gateAfter,async s=>{cross.push(s);
    if(shot && s.tick>=prev+3){prev=s.tick;await shot('gate-traverse',s,'motion','gate-traverse');}});
  const far=await mark('past-gate');cross.push(far);
  assert(past(far)&&far.door.passable && (far.outcome==='none'||far.outcome==='victory'));
  assert(cross.some((s,i)=>i&&past(s)&&!past(cross[i-1])&&cross[i-1].door.passable&&s.door.passable));
  for(let i=1;i<cross.length;i++){
    const a=cross[i-1],s=cross[i]; assert.equal(a.attemptId,s.attemptId);
    assert(Math.hypot(...s.avatar.position.map((v,j)=>v-a.avatar.position[j]))<=route.maxStep*(s.tick-a.tick)+.001,'discontinuous crossing');
  }
  await go(route.exit);const win=await mark('victory','contrast');
  assert(win.outcome==='victory' && win.goalCrossed && past(win) && win.attemptId===start.attemptId);
  const ev=await events(page,firstSeq),current=ev.filter(e=>e.attemptId===win.attemptId);
  const on=k=>current.filter(e=>e.type==='contact_changed' && e.data.objectId===k && e.data.active);
  const a=on('A'),bb=on('B'),unlocked=current.find(e=>e.type==='door_state_changed'&&e.data.unlocked),opened=current.find(e=>e.type==='door_state_changed'&&e.data.passable);
  assert.equal(a.length,1);assert.equal(bb.length,kind==='short-hold-and-recover'?2:1);
  assert(a[0].sequence<bb[0].sequence);assert.equal(bb.at(-1).tick,since);assert.equal(unlocked?.tick,since+120);
  assert(opened && opened.tick>=unlocked.tick && opened.tick<=unlocked.tick+30 && opened.tick<=near.tick);
  assert(current.some(e=>e.type==='outcome_changed' && e.tick===win.tick && e.data.outcome==='victory'));
  assert(ev.every(e=>e.type!=='scenario_loaded'));
  const inputs=await page.evaluate(i=>window.__plateInputLog.slice(i),inputsStart);
  assert(inputs.length>0 && inputs.every(e=>e.trusted));assert.equal(inputs.filter(e=>e.type==='keydown').length,inputs.filter(e=>e.type==='keyup').length);
  Object.assign(record,{verified:true,events:ev,inputs,crossing:cross.map(s=>({tick:s.tick,position:s.avatar.position})),winningAttempt:win.attemptId});
}

const kinds=['standard','fall-and-recover','short-hold-and-recover'];
const emptySoak=()=>({elapsedMs:0,browserPages:0,clock:'real',normal:0,recoveries:[0,0],status:'unknown'});
async function soak(id,cfg,out,url,route,artifactVersion) {
  const summary=emptySoak(), rounds=[],receipt={id,artifactVersion,routeKinds:kinds,rounds,summary};
  // Reserve the receipt before launching so a repeat cannot erase a prior measurement.
  await writeFile(join(out,'soak.json'),JSON.stringify(receipt)+'\n',{flag:'wx'});
  let browser,page,start;
  try {
    browser=await browserForPlates(); const ses=await enter(browser,url,false); page=ses.page; summary.browserPages=1;
    start=performance.now(); receipt.startedUtc=new Date().toISOString(); receipt.initial=ses.initial;
    while(elapsed(start)<600000){
      const i=rounds.length%kinds.length,rec={kind:kinds[i],startMs:elapsed(start)}; rounds.push(rec);
      await journey(id,ses,route,kinds[i],rec);
      rec.endMs=elapsed(start); if(i===0)summary.normal=Math.min(10,summary.normal+1);
      else summary.recoveries[i-1]=Math.min(10,summary.recoveries[i-1]+1);
      summary.elapsedMs=rec.endMs;
      await save(join(out,'soak.json'),receipt);
    }
    ses.check();assert.equal(browser.contexts().length,1);assert.equal(page.context().pages().length,1);
    assert(summary.normal===10 && summary.recoveries.every(n=>n===10),'Insufficient verified rounds');summary.status='completed';
  } catch(e){summary.detail=String(e);console.error(id,'soak:',String(e));}
  finally{
    if(start!==undefined)summary.elapsedMs=elapsed(start);
    receipt.finishedUtc=new Date().toISOString();
    if(page&&!page.isClosed()&&summary.status!=='completed'){
      receipt.issueState=await sample(page).catch(()=>null);receipt.issueEvents=await events(page).catch(()=>null);
    }
    await save(join(out,'soak.json'),receipt);await browser?.close();
  }
  return summary;
}
if(self && process.argv[2]==='soak')await Promise.all(process.argv.slice(3).map(async id=>{
  const out=join(output,id),cfg=await prepare(id,out),s=await serveReference(0,cfg.gameDir);
  try{console.log(id,await soak(id,cfg,out,s.url,await json(join(base(id),'replay.json')),await artifactDigest(cfg.gameDir)));}
  finally{await s.close();}
}));

async function captures(id,cfg,out,url,route,artifactVersion,frames) {
  const dir=await mkdtemp(join(out,'routes-')), receipt={id,artifactVersion,clock:'paused browser clock; manual advancement of rAF',
    urlPath:cfg.urlPath,gameDir:cfg.gameDir,gatePath:cfg.gatePath,rounds:[],frames},path=join(dir,'traces.json');
  const browser=await browserForPlates();
  try{
    for(const [i,kind] of kinds.entries()){
      const caseId=['finish','recover_and_finish','release_before_threshold'][i];
      const session=await enter(browser,url,true),{page}=session;
      const rec={caseId,kind,verified:false,initial:session.initial};receipt.rounds.push(rec);
      const shot=async(phase,s,kind,series)=>{
        // Each dense series has one source page/attempt. Keep the outcome landmarks on every route.
        if(series && !((i===0 && ['gate-change','gate-traverse'].includes(series)) || (i===1 && series==='hazard') || (i===2 && series==='release')))return;
        const file=join(dir,`${String(frames.length+1).padStart(3,'0')}-${caseId}-${phase}-a${s.attemptId}-t${s.tick}.png`);
        const bytes=await page.screenshot({path:file,timeout:15000});
        const after=await sample(page);assert.equal(s.attemptId,after.attemptId);assert.equal(s.tick,after.tick,'Screenshot advanced simulation');
        frames.push({file,kind,phase,caseId,tick:s.tick,attemptId:s.attemptId,...(series?{series}:{}),sha256:digest(bytes)});
      };
      try{await journey(id,session,route,kind,rec,shot);session.check();}
      catch(e){rec.issue=String(e);rec.lastState=await sample(page);rec.observedEvents=await events(page);throw e;}
      finally{await save(path,receipt);await page.close();}
    }
  }finally{await browser.close();}
  return path;
}

function checkSoakReceipt(r,id,version) {
  assert.equal(r.id,id);assert.equal(r.artifactVersion,version);
  const s=r.summary;
  if(s.status==='completed'){
    assert(r.finishedUtc && s.clock==='real' && s.browserPages===1 && s.elapsedMs>=600000 && !s.detail);
    assert(r.rounds.at(-1).endMs>=600000);
    assert(Math.abs((Date.parse(r.finishedUtc)-Date.parse(r.startedUtc))-s.elapsedMs)<3000,'wall and monotonic duration disagree');
    let previousAttempt=-1,previousMs=-Infinity;
    for(const [index,q] of r.rounds.entries()){
      assert(q.verified && q.kind===kinds[index%kinds.length] && q.endMs>q.startMs);
      const ev=q.events;assert(ev.every(e=>e.type!=='scenario_loaded'));
      const restarts=ev.filter(e=>e.type==='attempt_restarted');
      assert.equal(restarts.length,(index>0?1:0)+(q.kind==='fall-and-recover'?1:0));
      assert(restarts.every(e=>e.tick===0 && e.data.scenario===null && e.data.previousAttemptId===e.attemptId-1));
      assert.equal(q.winningAttempt,previousAttempt+(q.kind==='fall-and-recover'?2:1));previousAttempt=q.winningAttempt;
      for(const k of q.inputs){assert(k.trusted && k.browserMs>=previousMs);previousMs=k.browserMs;}
    }
    assert(previousMs-r.rounds[0].inputs[0].browserMs>=s.elapsedMs-2000,'browser input span does not cover real-clock session');
    const verified=k=>r.rounds.filter(q=>q.kind===k && q.verified && q.landmarks.at(-1).outcome==='victory' &&
      q.events.some(e=>e.type==='outcome_changed'&&e.data.outcome==='victory') &&
      q.inputs.length>0 && q.inputs.every(e=>e.trusted)).length;
    assert.deepEqual([s.normal,...s.recoveries],kinds.map(k=>Math.min(10,verified(k))));
    assert.deepEqual([s.normal,...s.recoveries],[10,10,10]);
  }
  return s;
}

// These controls are supplemental observations of the actual games, not retroactive changes
// to the archived reports or to their case sets. Both originate at the default playable entry.
async function countercheck(id,cfg,out,url,version) {
  const index=join(out,'countercheck.json');
  if(existsSync(index)){
    const prior=await json(index);assert.equal(prior.id,id);assert.equal(prior.artifactVersion,version);assert(prior.verified);
    return prior;
  }
  const dir=await mkdtemp(join(out,'counter-')),browser=await browserForPlates();
  try{
    const session=await enter(browser,url,true),page=session.page,flat=id==='P02';
    const frames=[],trace=[],caseId=flat?undefined:'no_victory_below_exit';
    const saveFrame=async(phase,kind)=>{
      const s=await sample(page),file=join(dir,`${String(frames.length).padStart(2,'0')}-${phase}-${s.tick}.png`);
      const bytes=await page.screenshot({path:file});assert.equal((await sample(page)).tick,s.tick);
      frames.push({file,phase,kind,...(caseId?{caseId}:{}),attemptId:s.attemptId,tick:s.tick,sha256:digest(bytes)});
    };
    const move=async(key,done)=>{
      await page.keyboard.down(key);
      try{
        for(let i=0;i<175;i++){
          const s=await sample(page);trace.push(s);if(done(s))return s;
          assert.equal(s.outcome,'none');await page.clock.runFor(32);
        }
        throw Error('Negative control did not reach position: '+key);
      }finally{await page.keyboard.up(key);}
    };
    await saveFrame('counter-entry','entry');
    if(!flat){
      // The lower floor ends at z=1.45 before the upper exit. The west side clears the crate stop.
      await move('a',s=>s.avatar.position[0]<=-2.1);await move('w',s=>s.avatar.position[2]<=1.85);
      await saveFrame('lower-floor-toward-exit','scene');
      await move('w',s=>s.avatar.supportSurface===null);await saveFrame('lower-floor-ended','contrast');
      await move('w',s=>s.outcome==='failure');await saveFrame('fell-below-upper-exit','contrast');
      const last=trace.at(-1),p=last.avatar.position,v=trace[0].avatar.position;
      assert(trace.some(s=>s.avatar.supportSurface==='lower' && s.avatar.position[2]<1.7));
      assert(trace.every(s=>s.avatar.supportSurface!=='upper' && !s.door.unlocked && !s.goalCrossed && s.outcome!=='victory'));
      assert(last.outcome==='failure' && p[1]<-3.6 && Math.hypot(p[0],p[2]+4.39)<Math.hypot(v[0],v[2]+4.39));
    }else{
      // Along the outside of the real pit's north edge, leaving clearance for the avatar's radius.
      await move('s',s=>s.avatar.position[2]>=5.45);await move('d',s=>s.avatar.position[0]>=3.8);
      await saveFrame('outside-pit-start','scene');await move('d',s=>s.avatar.position[0]>=5.5);
      await saveFrame('alongside-pit','contrast');await move('d',s=>s.avatar.position[0]>=7.7);
      await saveFrame('cleared-pit-edge','contrast');
      assert(trace.every(s=>s.avatar.position[1]===0 && s.avatar.position[2]+.25<350/60 && s.outcome==='none' && !s.goalCrossed));
      assert(trace.some(s=>s.avatar.position[0]>238/60 && s.avatar.position[0]<442/60 && s.avatar.position[2]>5.4));
    }
    const ev=await events(page),inputs=await page.evaluate(()=>window.__plateInputLog);
    assert(inputs.length && inputs.every(k=>k.trusted));assert(ev.every(e=>e.type!=='scenario_loaded' && e.type!=='attempt_restarted'));
    assert(flat ? !ev.some(e=>e.data.objectId==='pit'||e.type==='outcome_changed') : ev.some(e=>e.type==='outcome_changed'&&e.data.outcome==='failure'));
    session.check();
    const control={id,artifactVersion:version,verified:true,frames,trace,events:ev,inputs,
      note:flat?'Additional native control: traversed the north side of the pit, within one avatar radius plus clearance of its boundary, without a pit contact or failure.':
        'Additional native control for no_victory_below_exit (not in the original P01 gate): approached the exit from below until the lower floor ended; observed falling and failure, never unlock, gate crossing or victory. The exit projection itself was not reached.'};
    await save(index,control);return control;
  }finally{await browser.close();}
}
function attachControl(e,extra,out){
  assert(extra.verified && e.id===extra.id && e.artifactVersion===extra.artifactVersion);
  if(!e.notes.includes(extra.note))e.notes.push(extra.note);
  const known=new Set(e.frames.map(f=>f.file));e.frames.push(...extra.frames.filter(f=>!known.has(f.file)));
  e.countercheckPath=join(out,'countercheck.json');
}

// Replay ONLY the recorded native key changes at their original attempt/tick. This is a
// reproducibility check of scripted evidence, not a model strategy or a new route search.
async function reproduce(id,cfg,out,url,tracesPath) {
  const source=await json(tracesPath),checks=[],browser=await browserForPlates();
  try{
    for(const round of source.rounds){
      assert(round.verified);
      const session=await enter(browser,url,true),p=session.page;
      try{
        for(const key of round.inputs){
          let s=await sample(p);assert.equal(s.attemptId,key.attemptId);
          while(s.tick<key.tick){
            assert.equal(s.outcome,'none','input requested beyond a terminal tick');
            await p.clock.runFor(Math.max(2,Math.floor((key.tick-s.tick-1)*1000/60)));
            s=await sample(p);
          }
          assert.equal(s.tick,key.tick);assert(/^Key[WASDR]$/.test(key.code));
          const k=key.code.at(-1).toLowerCase();
          if(key.type==='keydown')await p.keyboard.down(k);else{assert.equal(key.type,'keyup');await p.keyboard.up(k);}
        }
        const final=await sample(p),ev=await events(p);assert.deepEqual(ev,round.events);
        const {label,...target}=round.landmarks.at(-1);assert.equal(label,'victory');assert.deepEqual(final,target);
        const project=xs=>xs.map(({browserMs,...action})=>action);
        const keys=await p.evaluate(()=>window.__plateInputLog);assert.deepEqual(project(keys),project(round.inputs));
        session.check();checks.push({kind:round.kind,matched:true,inputs:keys,events:ev,final});
      }finally{await p.close();}
    }
    const result={id,artifactVersion:source.artifactVersion,source:tracesPath,method:'Fresh page per route; replay recorded native keyboard transitions at the recorded attempt/tick; compare trusted input, exact game event stream and full final snapshot.',checks};
    const path=join(dirname(tracesPath),'input-reproduction.json');await save(path,result);return path;
  }finally{await browser.close();}
}

async function auditEvidence(id,out) {
  const data=await json(join(out,'evidence.json')),cfg=await prepare(id,out),version=await artifactDigest(cfg.gameDir);
  assert.equal(data.id,id);assert.equal(data.artifactVersion,version);assert.equal(data.gatePath,cfg.gatePath);
  const routes=await json(data.routeTracePath);assert.equal(routes.artifactVersion,version);
  assert.deepEqual(routes.rounds.map(r=>r.kind),kinds);assert(routes.rounds.every(r=>r.verified));
  const gates=[];
  for(const r of routes.rounds){
    assert(r.inputs.length && r.inputs.every(k=>k.trusted));
    assert(r.events.every(e=>e.type!=='scenario_loaded'));const last=r.landmarks.at(-1);
    assert(last.outcome==='victory' && last.goalCrossed);
    const events=r.events.filter(e=>e.attemptId===last.attemptId),on=events.filter(e=>e.data.objectId==='B'&&e.data.active).at(-1);
    const unlock=events.find(e=>e.type==='door_state_changed'&&e.data.unlocked);
    assert.equal(unlock.tick-on.tick,120);gates.push({kind:r.kind,B:on.tick,unlocked:unlock.tick,victory:last.tick});
  }
  assert.equal(new Set(data.frames.map(f=>f.file)).size,data.frames.length);
  for(const f of data.frames){assert(Number.isSafeInteger(f.tick));assert.equal(digest(await readFile(f.file)),f.sha256);}
  const receipt=await json(data.soakTracePath??join(out,'soak.json'));checkSoakReceipt(receipt,id,version);
  if(receipt.finishedUtc)assert.deepEqual(data.soak,receipt.summary);
  return {id,artifactVersion:version,frames:data.frames.length,gates,soak:data.soak};
}

export async function exercise(id,cfg,out) {
  out=resolve(out); const expected=await prepare(id,out);
  for(const key of ['gameDir','urlPath','gatePath'])assert.equal(cfg[key],expected[key],key);
  const version=await artifactDigest(cfg.gameDir),server=await serveReference(0,cfg.gameDir);
  const route=await json(join(base(id),'replay.json')),url=new URL(cfg.urlPath,server.url).href;
  const data={id,artifactVersion:version,gatePath:cfg.gatePath,gameDir:cfg.gameDir,urlPath:cfg.urlPath,frames:[],notes:[
    'Evaluator-scripted native keyboard routes, not autonomous decisions or optional play. No scenario setup or reload.',
    'Soak recovery counts are ordered: fall, R and finish; release B before threshold, recontact and finish.'
  ],soak:emptySoak()};
  const retryPath=join(out,'soak-retry-index.json'), priorRun=existsSync(retryPath)?await json(retryPath):null;
  const evidencePath=join(out,'evidence.json'),soakPath=priorRun?.path??join(out,'soak.json');
  if(priorRun){data.soakHistory=[priorRun.first];data.notes.push(priorRun.note);}
  // A standalone soak may already be underway (the CLI can launch it before screenshots).
  // Only join a matching receipt; never infer completion from time spent waiting for it.
  const prior=existsSync(soakPath)?await json(soakPath):null;
  if(prior)checkSoakReceipt(prior,id,version);
  let routesDone=false,soakDone=false;
  const publish=async()=>{
    // Only publish complete frame sets; do not let an in-progress soak masquerade as complete.
    if(routesDone && !soakDone && existsSync(soakPath)) {
      const receipt=await json(soakPath);data.soak=checkSoakReceipt(receipt,id,version);
      if(!receipt.finishedUtc)data.soak={...data.soak,status:'unknown',detail:'Real-clock run still in progress; see soak.json.'};
    }
    if(routesDone)await save(evidencePath,data);
  };
  try{
    const results=await Promise.allSettled([ (async()=>{
      data.routeTracePath=await captures(id,cfg,out,url,route,version,data.frames);
      attachControl(data,await countercheck(id,cfg,out,url,version),out);
      data.determinismPath=await reproduce(id,cfg,out,url,data.routeTracePath);
      data.notes.push('Each scripted route begins on a fresh deterministic page. Gate crossing checked against contiguous observations; unlock checked at the last B activation +120 ticks. Per-round snapshots, trusted key events and game events are in routeTracePath.');
      routesDone=true;await publish();console.log(id,'routes ready:',evidencePath);
    })(),(async()=>{
      let result;
      if(!prior)result=await soak(id,cfg,out,url,route,version);
      else{
        let r=prior;const waitStart=performance.now();
        while(!r.finishedUtc && elapsed(waitStart)<660000){await sleep(1500);r=await json(soakPath);checkSoakReceipt(r,id,version);}
        result=r.finishedUtc?checkSoakReceipt(r,id,version):{...r.summary,status:'unknown',detail:'No final receipt from the previously launched soak.'};
      }
      data.soak=result;data.soakTracePath=soakPath;soakDone=true;
    })() ]);
    for(const r of results)if(r.status==='rejected')data.notes.push('Exercise error: '+String(r.reason));
    await save(evidencePath,data);
    for(const r of results)if(r.status==='rejected')throw r.reason;
    return data;
  }finally{await server.close();}
}

if(self && process.argv[2]==='exercise')await Promise.all(process.argv.slice(3).map(async id=>{
  const out=join(output,id),data=await exercise(id,await prepare(id,out),out);
  console.log(id, `${data.frames.length} deterministic frames.`, data.soak);
}));
if(self && process.argv[2]==='countercheck')await Promise.all(process.argv.slice(3).map(async id=>{
  const out=join(output,id),cfg=await prepare(id,out),s=await serveReference(0,cfg.gameDir);
  try{const extra=await countercheck(id,cfg,out,s.url,await artifactDigest(cfg.gameDir));
    const p=join(out,'evidence.json');if(existsSync(p)){const e=await json(p);attachControl(e,extra,out);await save(p,e);}
    console.log(id,extra.note);
  }finally{await s.close();}
}));
if(self && process.argv[2]==='audit')for(const id of process.argv.slice(3))console.log(await auditEvidence(id,join(output,id)));
if(self && process.argv[2]==='verify-routes')for(const id of process.argv.slice(3)){
  const out=join(output,id),cfg=await prepare(id,out),e=await json(join(out,'evidence.json')),s=await serveReference(0,cfg.gameDir);
  try{console.log(id,'tick-exact input reproduction:',await reproduce(id,cfg,out,s.url,e.routeTracePath));}
  finally{await s.close();}
}
if(self && process.argv[2]==='finalize')for(const id of process.argv.slice(3)){
  const out=join(output,id),p=join(out,'evidence.json'),e=await json(p),control=await json(join(out,'countercheck.json'));
  const cfg=await prepare(id,out);
  if(e.gatePath!==cfg.gatePath){e.archivedGatePath=e.gatePath;e.gatePath=cfg.gatePath;e.notes.push('Qualification uses the fresh official evaluator report, including the lower-floor negative. Earlier native route traces reference the archived gate on the identical artifact hash.');}
  attachControl(e,control,out);const path=join(dirname(e.routeTracePath),'input-reproduction.json'),r=await json(path);
  assert.equal(r.id,id);assert.equal(r.source,e.routeTracePath);assert.equal(r.artifactVersion,e.artifactVersion);
  assert(r.checks.length===3 && r.checks.every(c=>c.matched));e.determinismPath=path;await save(p,e);console.log(await auditEvidence(id,out));
}
if(self && process.argv[2]==='retry-soak')await Promise.all(process.argv.slice(3).map(async id=>{
  const out=join(output,id),cfg=await prepare(id,out),version=await artifactDigest(cfg.gameDir),first=join(out,'soak.json');
  const original=await json(first);assert(original.finishedUtc && original.summary.status==='unknown','Only retry an inconclusive finalized session');
  const idx=join(out,'soak-retry-index.json');assert(!existsSync(idx),'A repeat is already recorded');
  const tmp=await mkdtemp(join(out,'soak-retry-')),path=join(tmp,'soak.json'),s=await serveReference(0,cfg.gameDir);
  const note='The original single-page soak stopped early (see soakHistory): the reviewer key-up passed the approach waypoint. This repeat starts from zero in a fresh page, observes crossing continuously from the open gate, and does not pool durations or counts.';
  try{
    const repeat=await soak(id,cfg,tmp,s.url,await json(join(base(id),'replay.json')),version);
    checkSoakReceipt(await json(path),id,version);const h={path:first,summary:original.summary};
    await save(idx,{id,artifactVersion:version,path,first:h,note});
    const p=join(out,'evidence.json'),e=await json(p);
    e.soak=repeat;e.soakTracePath=path;e.soakHistory=[h];e.notes.push(note);
    if(existsSync(join(out,'countercheck.json')))attachControl(e,await json(join(out,'countercheck.json')),out);
    await save(p,e);console.log(id,'independent soak repeat',repeat);
  }finally{await s.close();}
}));
