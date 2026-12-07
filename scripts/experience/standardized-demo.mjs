// Read-only archive adapter and same-document native player. No model in this module.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {artifactDigest,validateReport} from '../browser-evaluation.mjs';
import {auditSample} from './score.mjs';
import {get,events} from './native-page.mjs';

export const root=fileURLToPath(new URL('../../',import.meta.url)), base=join(root,'runs/agent-cohort-001/standardized');
export const ids=['P01','P02','P05','P06'], model='qwen4-max', protocol='standardized-handover-1';
export const load=async f=>JSON.parse(await readFile(f)), save=(f,x)=>writeFile(f,JSON.stringify(x,null,2)+'\n',{flag:'wx'});
export const sha=b=>createHash('sha256').update(b).digest('hex'), hash=x=>sha(JSON.stringify(x));
export const keys=id=>['w','a','s','d',...(['P05','P06'].includes(id)?['e']:[]),'r','wait'];
const prior=join(root,'runs/pwb-exp-dec06');

export async function plan(id){
  assert(ids.includes(id));const folder={P01:'plates/P01',P02:'plates/P02',P05:'keys',P06:'rescue'}[id];
  const old=await load(join(prior,folder,'evidence.json'));
  const cfg=id==='P06'?await load(join(root,'runs/agent-cohort-001/rescue-repeat/config.json')):old;
  const {gameDir,gatePath,urlPath,artifactVersion}=cfg;
  assert.equal(urlPath,id==='P06'?'/?task=P06':'/');assert.equal(await artifactDigest(gameDir),artifactVersion);
  const gate=await load(gatePath);validateReport(gate);assert.equal(gate.taskId,id);assert.equal(gate.recordKind,'run');
  assert(gate.summary.strictTaskSuccess);assert.equal(gate.artifactVersion,artifactVersion);
  const index=await load(join(prior,'model',id,'index.json'));
  assert.deepEqual(index.starts.map(s=>s.run),Array.from({length:6},(_,i)=>`start-${i+1}`));
  const first=index.starts.find(s=>s.reached&&!s.error);let source,commands,entry,target,eventTarget,frameSteps;
  if(id==='P01'){
    assert(!first);source=old.routeTracePath;const routes=await load(source);assert.equal(routes.artifactVersion,artifactVersion);
    const r=routes.rounds.find(r=>r.caseId==='finish'&&r.kind==='standard');assert(r.verified&&r.inputs.every(k=>k.trusted&&/^Key[WASD]$/.test(k.code)));
    commands=r.inputs.map(({attemptId,tick,code,type})=>({attemptId,tick,key:code.at(-1).toLowerCase(),type}));entry=r.initial;
    const {label,...z}=r.landmarks.at(-1);assert.equal(label,'victory');target=z;eventTarget=r.events;frameSteps=[2,8,10,14];
  }else{
    assert.equal(first.run,id==='P02'?'start-4':'start-1');source=join(prior,'model',id,first.run,'trace.json');
    const t=await load(source),build=await load(join(prior,'model',id,'build.json'));
    assert.equal(t.artifactVersion,old.artifactVersion);
    assert(auditSample(t,build,first.run,60,id==='P06'?'unsupported':'supported').won);
    commands=t.actions.filter(a=>a.phase==='first').map(({key,ms,before,after})=>({key,ms,...(id==='P06'&&{from:before.tick,to:after.tick})}));entry=t.initial;target=t.firstWin;
    const win=t.events.find(e=>e.attemptId===target.attemptId&&e.tick===target.tick&&e.type==='outcome_changed'&&e.data.outcome==='victory');
    eventTarget=t.events.filter(e=>e.sequence<=win.sequence);
    frameSteps={P02:[3,12,41,50,53],P05:[1,6,11,13],P06:[1,9,11,18,24]}[id];
  }
  assert(frameSteps.every(i=>i>0&&i<commands.length));const hz=(await load(join(root,`pilot/builder/${id}.json`))).clockAndUnits.simulationTickHz;assert.equal(hz,60);
  return {protocol,id,artifactVersion,gameDir,gatePath,gateSHA:sha(await readFile(gatePath)),urlPath,source,sourceSHA:sha(await readFile(source)),
    sourceArtifact:old.artifactVersion,sourceRun:first?.run??'finish',mode:id==='P01'?'native-ticks':id==='P06'?'key-at-tick':'key-ms',commands,entry,target,eventTarget,frameSteps,hz};
}

export async function browser(){
  const executablePath=process.env.CHROME_PATH||['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium',chromium.executablePath()].find(existsSync);
  assert(executablePath,'Set CHROME_PATH to an installed browser');
  // Browser process never inherits API credentials.
  const env=Object.fromEntries(['HOME','PATH','TMPDIR','SystemRoot','LANG','USER','LOGNAME'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
  return chromium.launch({executablePath,env,args:['--disable-background-networking','--disable-sync',...(process.platform==='darwin'?['--use-angle=metal','--enable-gpu']:['--use-angle=swiftshader','--enable-unsafe-swiftshader'])]});
}
export async function openPlayer(b,server,p){
  const page=await b.newPage({viewport:{width:960,height:720},deviceScaleFactor:1,serviceWorkers:'block'}); // private context by construction
  try{
    const navigations=[],issues=[];page.on('framenavigated',f=>{if(f===page.mainFrame())navigations.push(f.url());});
    page.on('pageerror',e=>issues.push(e.message));page.on('crash',()=>issues.push('page crash'));
    const url=new URL(p.urlPath,server.url).href;
    await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(url).origin?r.continue():r.abort());
    await page.clock.install({time:new Date('2020-01-01T00:00:00Z')});await page.clock.pauseAt(new Date('2020-01-01T00:00:10Z'));
    await page.addInitScript(()=>{
      const inputs=[];window.__standardizedWitness={doc:crypto.randomUUID(),origin:performance.timeOrigin,inputs};
      for(const type of ['keydown','keyup'])window.addEventListener(type,e=>{
        const s=window.__gameTest?.getSnapshot();inputs.push({type,code:e.code,trusted:e.isTrusted,attemptId:s?.attemptId,tick:s?.tick,ms:performance.now()});
      },true);
    });await page.goto(url);await page.waitForFunction(()=>!!window.__gameTest,null,{polling:50,timeout:15000});
    // Align the first input with the archived entry tick without writing game state.
    await toTick(page,0,p.entry.tick);assert.deepEqual(await get(page),p.entry,'normal entry differs');assert(await page.locator('canvas').first().isVisible());
    return {page,url,navigations,issues};
  }catch(e){await page.close();throw e;}
}
async function toTick(page,attempt,target){
  for(let i=0;i<160;i++){
    const s=await get(page);assert.equal(s.attemptId,attempt);assert(s.tick<=target,'missed recorded tick');if(s.tick===target)return;
    assert.equal(s.outcome,'none');await page.clock.runFor(Math.max(2,Math.floor((target-s.tick-1)*1000/60)));
  }throw Error('stalled before archived tick');
}
export const geometry=s=>[s.attemptId,s.tick,s.outcome];
export const witness=page=>page.evaluate(()=>({...window.__standardizedWitness,now:performance.now()}));
export async function frame(page,dir,frames,phase){
  const s=await get(page),{doc,now}=await witness(page),file=`frame-${String(frames.length).padStart(3,'0')}.png`;
  const bytes=await page.screenshot({path:join(dir,file)});assert.deepEqual(await get(page),s,'screenshot advanced clock');
  frames.push({file,sha256:sha(bytes),phase,doc,now,state:geometry(s)});return frames.length-1;
}
export async function demonstrate(session,p,dir,t){
  const {page}=session;t.entry=await get(page);t.doc=(await witness(page)).doc;
  await frame(page,dir,t.frames,'demo');
  for(const [i,c] of p.commands.entries()){
    if(p.mode==='native-ticks'){
      await toTick(page,c.attemptId,c.tick);assert(['keydown','keyup'].includes(c.type));await page.keyboard[c.type==='keydown'?'down':'up'](c.key);
    }else{
      assert(keys(p.id).includes(c.key)&&c.ms>=16&&c.ms<=5000);
      if(p.mode==='key-at-tick')assert.equal((await get(page)).tick,c.from);
      if(c.key!=='wait')await page.keyboard.down(c.key);
      try{if(p.mode==='key-at-tick')await toTick(page,0,c.to);else await page.clock.runFor(c.ms);}finally{if(c.key!=='wait')await page.keyboard.up(c.key);}
    }
    if(p.frameSteps.includes(i+1))await frame(page,dir,t.frames,'demo');
  }
  t.victory=await get(page);t.demoEvents=await events(page);t.boundary=await witness(page);await frame(page,dir,t.frames,'handover');checkDemo(p,t);
}
const transitions=es=>es.map(({attemptId,type,data})=>[attemptId,type,data]);
export function checkDemo(p,t){
  assert.deepEqual(t.entry,p.entry);assert.equal(t.entry.attemptId,0);assert.equal(t.entry.outcome,'none');
  assert.equal(t.victory.outcome,'victory');assert.equal(t.victory.attemptId,p.target.attemptId);assert.equal(t.boundary.doc,t.doc);
  const es=t.demoEvents,win=es.find(e=>e.type==='outcome_changed'&&e.data.outcome==='victory');assert(win&&win.tick===t.victory.tick&&win.attemptId===t.victory.attemptId);
  if(p.mode==='native-ticks'){assert.deepEqual(t.victory,p.target);assert.deepEqual(es,p.eventTarget);}else{
    // rAF phase can differ by one tick when replaying fixed milliseconds. Check all logical milestones,
    // not floating-point pulse impact coordinates. Never tolerate a different finish or extra attempt.
    const meaningful=es=>transitions(es.filter(e=>e.type!=='shot_resolved'));
    assert.deepEqual(meaningful(es),meaningful(p.eventTarget));
    if(p.id==='P06'){assert(!t.victory.emitter.active&&t.victory.worker.rescued&&win.data.cause==='exit');}
    if(p.id==='P05')assert(t.victory.traversedBranch===p.target.traversedBranch&&t.victory.doors[t.victory.traversedBranch].passable);
    if(p.id==='P02')assert(t.victory.goalCrossed&&t.victory.door.passable);
  }
  const ins=t.boundary.inputs;assert(ins.length&&ins.every(k=>k.trusted===true));
  const names=ins.map(k=>[k.code,k.type]);const code=k=>'Key'+k.toUpperCase();
  if(p.mode==='native-ticks')assert.deepEqual(ins.map(k=>[k.code,k.type,k.attemptId,k.tick]),p.commands.map(c=>[code(c.key),c.type,c.attemptId,c.tick]));
  else{assert.deepEqual(names,p.commands.filter(c=>c.key!=='wait').flatMap(c=>[[code(c.key),'keydown'],[code(c.key),'keyup']]));
    if(p.mode==='key-at-tick'){assert.deepEqual(ins.map(k=>k.tick),p.commands.filter(c=>c.key!=='wait').flatMap(c=>[c.from,c.to]));assert.deepEqual(t.victory,p.target);assert.deepEqual(es,p.eventTarget);}
    else{let now=t.frames[0].now,k=0;for(const c of p.commands){if(c.key!=='wait'){assert.equal(ins[k++].ms,now);assert.equal(ins[k++].ms,now+c.ms);}now+=c.ms;}assert.equal(now,t.boundary.now);}}
  const fs=t.frames.slice(0,p.frameSteps.length+2);assert.equal(fs.length,p.frameSteps.length+2);
  assert.deepEqual(fs.map(f=>f.phase),[...Array(fs.length-1).fill('demo'),'handover']);assert(fs.every(f=>f.doc===t.doc));
  assert.deepEqual(fs[0].state,geometry(t.entry));assert.deepEqual(fs.at(-1).state,geometry(t.victory));assert.equal(fs.at(-1).now,t.boundary.now);
  assert(new Set(fs.slice(0,-1).filter(f=>f.state[2]==='none').map(f=>f.sha256)).size>=3,'missing distinct in-play screenshots');
}
