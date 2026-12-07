// Local A/C evidence experiment. No model client, credentials, or external services.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, writeFile, readdir, symlink, cp, copyFile, rename } from 'node:fs/promises';
import { join, relative, resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { artifactDigest, validateReport } from '../browser-evaluation.mjs';
import { serveReference } from '../server.mjs';
import { chromium } from 'playwright-core';
import { PNG } from 'pngjs';

const root=fileURLToPath(new URL('../../',import.meta.url)), here=p=>resolve(root,p), rel=p=>relative(root,p);
const out=here('runs/pwb-exp-dec06/local'), docs=here('experiments/local-experience-pilot-001');
const json=async p=>JSON.parse((await readFile(p,'utf8')).replace(/^\uFEFF/,''));
const save=async(p,v)=>{await mkdir(dirname(p),{recursive:true});const tmp=p+`.${process.pid}.tmp`;await writeFile(tmp,JSON.stringify(v,null,2)+'\n');await rename(tmp,p)};
const sha=bytes=>createHash('sha256').update(bytes).digest('hex'), hash=async p=>sha(await readFile(p));
const manifest=await json(here('pilot/manifest.json'));
const tasks=manifest.tasks.filter(t=>/^[AC]\d\d$/.test(t.id)).sort((a,b)=>a.id.localeCompare(b.id));
const ids=tasks.map(t=>t.id), generated={A07:'baselines/high-repair-001/A07',C06:'baselines/high-repair-001/C06',C12:'baselines/c12/codex-001'};
const sets=['reference','generated'], fits=(set,t)=>set==='reference'||Object.hasOwn(generated,t.id);
const familyDir={'dual-plates':'p01','moving-platform':'platform','keys-and-resources':'keys',checkpoints:'checkpoints','spatial-pickup':'spatial-pickup','static-traversal':'static-traversal','line-of-fire':'line-of-fire',workshop:'workshop'};
const refDir=t=>here('references/'+(['A02','C02'].includes(t.id)?'plates-flat':familyDir[t.family]));
const folder=(set,t)=>set==='reference'?refDir(t):join(out,'packages',t.id);
const receipt=(set,t)=>join(out,'replay-receipts',set,t.id+'.json');
const guidePath='experiments/guide-validation-002/results.json', guide=await json(here(guidePath));
const env=Object.fromEntries(['PATH','HOME','USER','LOGNAME','LANG','TMPDIR','CHROME_PATH','SystemRoot'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
async function stage(t){
  const dir=folder('generated',t), base=here(generated[t.id]); await cp(join(base,'game'),dir,{recursive:true});
  for(const file of ['three.module.js','three.core.js'])await copyFile(here('node_modules/three/build/'+file),join(dir,file));
  await copyFile(here('node_modules/three/LICENSE'),join(dir,'LICENSE'));
  if(t.id==='C12')for(const file of ['C12.json','shared-runtime-interface.json'])await copyFile(here('pilot/builder/'+file),join(dir,file));
  assert.equal((await json(join(dir,t.id+'.json'))).id,t.id);
}
async function replay(set,t,retry=false){
  const dest=receipt(set,t).replace(/\.json$/,retry?'.retest.json':'.json'); if(existsSync(dest))return;
  if(set==='generated')await stage(t);
  const cwd=join(out,'evaluator-cwd');await mkdir(cwd,{recursive:true});
  for(const f of ['scripts','pilot','references','package-lock.json','node_modules'])try{await symlink(here(f),join(cwd,f))}catch(e){if(e.code!=='EEXIST')throw e}
  const args=[here(t.implementation.evaluator),'--task='+t.id];
  if(t.family==='dual-plates')args.push('--clock=virtual');
  if(set==='generated')args.push('--submission='+folder(set,t),'--replay='+here(generated[t.id]+'/replay.json'));
  const started=new Date().toISOString(), logs=join(out,'logs',set);await mkdir(logs,{recursive:true});
  const log=join(logs,t.id+(retry?'.retest':'')+'.log'), stream=createWriteStream(log), lines=[];
  const child=spawn(process.execPath,args,{cwd,env,stdio:['ignore','pipe','pipe']});let afterReport;
  for(const pipe of [child.stdout,child.stderr])pipe.on('data',b=>{lines.push(b);stream.write(b);if(!afterReport&&/^\S+ \{.*\} \d+ms .+$/m.test(b.toString()))afterReport=setTimeout(()=>child.kill('SIGTERM'),45000)});
  const [exitCode,signal]=await new Promise((r,j)=>{child.once('error',j);child.once('close',(code,sig)=>r([code,sig]))});clearTimeout(afterReport);await new Promise(r=>stream.end(r));
  const match=Buffer.concat(lines).toString().match(/^\S+ \{.*\} \d+ms (.+)$/m), path=match&&join(match[1].trim(),'report.json');
  if(!path)throw Error(`No report for ${set}/${t.id}, see ${log}`);
  const report=await json(path);validateReport(report);assert.equal(report.taskId,t.id);
  const version=await artifactDigest(folder(set,t)); assert.equal(report.artifactVersion,version+(set==='reference'?'/'+t.id:''));
  await save(dest,{set,id:t.id,started,finished:new Date().toISOString(),args,cwd,exitCode,signal,log:rel(log),report:rel(path),sha256:await hash(path),artifactVersion:report.artifactVersion});
  console.log(set,t.id,exitCode,report.cases.reduce((a,c)=>(a[c.status]=(a[c.status]||0)+1,a),{}));
}
async function runReplays(){const queue=sets.flatMap(set=>tasks.filter(t=>fits(set,t)).map(t=>[set,t]));
  const errors=[];await Promise.all(Array.from({length:3},async()=>{for(let job;(job=queue.shift());){try{await replay(...job)}catch(e){console.error(e);errors.push(String(e))}}}));assert.deepEqual(errors,[])}
if(process.argv[2]==='replay')await runReplays();
if(process.argv[2]==='retest'){const selected=process.argv.slice(3);for(const set of sets)for(const t of tasks.filter(t=>fits(set,t)&&(!selected.length||selected.includes(set+':'+t.id)))){
  const initial=await json(receipt(set,t)),r=await json(here(initial.report));if(r.cases.some(c=>c.status==='unverified'))await replay(set,t,true);
}}

const exe=env.CHROME_PATH||['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(existsSync);
async function browse(){const tmp=join(out,'browser-temp');await mkdir(tmp,{recursive:true});return chromium.launch({headless:true,executablePath:exe,env:{...env,TMPDIR:tmp},args:['--disable-background-networking','--disable-sync','--use-angle=swiftshader','--enable-unsafe-swiftshader']})}
async function enter(browser,server,set,t,virtual){
  const page=await browser.newPage({viewport:{width:960,height:720},deviceScaleFactor:1}),errors=[];
  page.on('pageerror',e=>errors.push(String(e)));page.on('crash',()=>errors.push('page crash'));
  await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(server.url).origin?r.continue():r.abort());
  if(virtual){await page.clock.install({time:new Date('2020-01-01T00:00:00Z')});await page.clock.pauseAt(new Date('2020-01-01T00:00:10Z'))}
  await page.addInitScript(()=>{window.localKeys=[];for(const type of ['keydown','keyup'])addEventListener(type,e=>window.localKeys.push({type,code:e.code,trusted:e.isTrusted,ms:performance.now(),tick:window.__gameTest?.getSnapshot()?.tick}))});
  const url=new URL(server.url);if(set==='reference')url.searchParams.set('task',t.id);
  assert((await page.goto(url.href)).ok());const start=page.getByRole('button',{name:/^(start(?: game)?|play(?: now)?|begin|开始(?:游戏)?|进入游戏)$/i});
  if(await start.count()===1&&await start.isVisible())await start.click();
  await page.waitForFunction(()=>typeof window.__gameTest?.getSnapshot==='function',null,{polling:50});if(virtual)await page.clock.runFor(64);
  return {page,errors};
}
// A07 is an atom with a reusable gate, not a delivery or retention test. One normal-entry page,
// real clock, only native inputs, alternating prompt crossing and physically blocked expiry + re-open.
async function soak(){const t=tasks.find(t=>t.id==='A07'),file=join(out,'soak/A07-v2.json');
  const server=await serveReference(0,refDir(t)),browser=await browse();try{
    const {page,errors}=await enter(browser,server,'reference',t,false);
    const snap=()=>page.evaluate(()=>({...window.__gameTest.getSnapshot(),browserMs:performance.now()}));
    const record={id:t.id,set:'reference',artifactVersion:await artifactDigest(refDir(t))+'/A07',browserVersion:browser.version(),started:new Date().toISOString(),url:page.url(),realClock:true,events:[],inputs:[],cycles:[],samples:[],errors};
    const start=performance.now(); const mark=async(label)=>{const row={label,wallMs:Math.round(performance.now()-start),state:await snap()};record.samples.push(row);return row.state};
    const wait=async(fn,arg)=>{await page.waitForFunction(fn,arg,{timeout:15000,polling:25})};
    const go=async(x,dir)=>{const k=dir===1?'d':'a';await page.keyboard.down(k);try{await wait(([x,dir])=>(window.__gameTest.getSnapshot().avatar.position[0]-x)*dir>=0,[x,dir])}finally{await page.keyboard.up(k)}};
    const opened=async()=>{await page.keyboard.press('e');await wait(()=>window.__gameTest.getSnapshot().gate.open);};
    const closed=()=>wait(()=>!window.__gameTest.getSnapshot().gate.open);
    try{await mark('normal entry');await go(-1.55,1);assert.equal((await mark('switch after ramp')).avatar.supportSurface,'upper');
      while(performance.now()-start<600000){const n=record.cycles.length,miss=n%2===1;await closed();await opened();const first=await mark('open');
        if(miss){await closed();await page.keyboard.down('d');try{await wait(()=>window.__gameTest.getSnapshot().avatar.position[0]>=0.23);const b=await mark('at closed gate');await wait(t=>window.__gameTest.getSnapshot().tick>=t+12,b.tick);const after=await mark('continued pressure');assert(!after.gate.open&&Math.abs(after.avatar.position[0]-b.avatar.position[0])<0.02&&after.avatar.position[0]<after.gate.position[0])}finally{await page.keyboard.up('d')}
          await go(-1.47,-1);await opened();await mark('reopen after physical block')}
        await go(0.72,1);const cross=await mark('crossed');assert(cross.gate.open&&cross.avatar.supportSurface==='upper'&&cross.avatar.position[0]>cross.gate.position[0]+0.25&&cross.attemptId===0&&cross.tick>first.tick);
        await go(-1.47,-1);const back=await mark('back at switch');assert(back.avatar.position[0]<back.gate.position[0]&&back.avatar.supportSurface==='upper'&&back.attemptId===0);
        record.cycles.push({n:n+1,kind:miss?'expiry-block-reopen-cross':'ordinary-cross',openTick:first.tick,crossTick:cross.tick,backTick:back.tick});
        if(n%10===0)await save(file+'.progress',record);
      }
    }catch(e){record.errors.push(String(e))}finally{record.wallMs=Math.round(performance.now()-start);record.events=await page.evaluate(()=>window.__gameTest.getEvents(-1));record.inputs=await page.evaluate(()=>window.localKeys);await save(file,record)}
    assert.deepEqual(record.errors,[]);assert(record.wallMs>=600000);console.log('A07 soak',record.wallMs,record.cycles.length);
  }finally{await browser.close();await server.close()}}
if(process.argv[2]==='soak')await soak();

// Registered local setups, independently specified native-key schedule (virtual milliseconds),
// a short 6-frame window sampled every 48 ms, and an observable local milestone. No state injection.
// Use one page per artifact, three public scenario loads. These are not independent players or loops from entry.
const configs={
  A01:['box_offset_from_A','box makes then releases lower plate contact',[[0,'+d'],[1220,'-d']],510,'plate'],
  A02:['box_offset_from_A','box makes then releases same-plane contact',[[0,'+d'],[1220,'-d']],510,'plate'],
  A03:['low_dock_before_departure','board at low dock and ride outbound',[[0,'+d'],[510,'-d']],1970,'lift'],
  A04:['slope_start','walk through intermediate ramp height to upper deck',[[0,'+d'],[1540,'-d']],120,'climb'],
  A05:['beside_sample','take the same-floor sample with E then move',[[100,'e'],[150,'+d'],[385,'-d']],0,'pickup'],
  A06:['one_key_at_matching_lock','spend the single amber key at the lower lock',[[100,'e'],[150,'+d'],[500,'-d']],0,'key'],
  A07:['gate_approach','open at switch and walk through upper gate',[[100,'e'],[150,'+d'],[1220,'-d']],70,'gate'],
  A08:['low_cover','small lateral adjustment then observe an emitter pulse stopped by cover',[[0,'+s'],[32,'-s']],1380,'cover'],
  A09:['upper_drop','walk off high ledge and land below',[[0,'+d'],[1090,'-d']],355,'land'],
  A10:['approach_upper','walk into upper checkpoint registration area',[[0,'+d'],[355,'-d']],90,'checkpoint'],
  C01:['box_on_A_before_B','arrive at upper B and hold while crate remains on A',[[0,'+d'],[288,'-d']],50,'dual'],
  C02:['box_on_A_before_B','arrive at planar B and hold while crate remains on A',[[0,'+d'],[288,'-d']],50,'dual'],
  C03:['high_dock_before_gate_opens','advance from the high dock as the gate opens',[[0,'+d'],[800,'-d']],155,'timed'],
  C05:['before_amber_pickup','upper-floor approach and amber pickup',[[0,'+d'],[450,'-d']],0,'amber'],
  C06:['bench_ready','craft just one kit from two materials then move away',[[100,'e'],[146,'+d'],[375,'-d']],0,'craft'],
  C07:['upper_trap_route','enter upper trap then retry at saved checkpoint',[[0,'+d'],[600,'-d'],[700,'r']],0,'retry'],
  C08:['elevated_shot','raised shot disables target; not an exit crossing',[[0,'+d'],[50,'-d'],[100,'Space'],[151,'+a'],[380,'-a']],0,'shot'],
  C09:['behind_wall','attempt pickup through partition then walk into obstruction',[[0,'+d'],[100,'e'],[470,'-d']],0,'occlusion'],
  C10:['before_bridge','retract bridge, then walk off unsupported edge',[[0,'e'],[62,'+d'],[1170,'-d']],220,'bridge'],
  C12:['upper_trap_route','upper trap and local retry; not the power-and-relay exit journey',[[0,'+d'],[800,'-d'],[900,'r']],0,'retry'],
};
function milestone(key,initial,last,events,frames){const has=(name,test=()=>true)=>events.some(e=>e.type===name&&test(e.data));const x=s=>s.avatar.position[0];switch(key){
  case 'plate':return !initial.plates.A.active&&!last.plates.A.active&&has('contact_changed',d=>d.active===true)&&has('contact_changed',d=>d.active===false)&&last.box.position[0]>0.34;
  case 'lift':return last.avatar.supportSurface==='lift'&&last.platform.phase==='outbound'&&last.avatar.position[1]>0;
  case 'climb':return initial.avatar.supportSurface==='lower'&&last.avatar.supportSurface==='upper'&&has('contact_changed',d=>d.objectId==='slope');
  case 'pickup':return !initial.sample.collected&&last.sample.collected&&last.inventory.sample===1&&has('inventory_changed');
  case 'key':return initial.inventory.amber===1&&last.inventory.amber===0&&last.doors.lower.passable&&!last.doors.upper.passable&&has('door_state_changed');
  case 'gate':return !initial.gate.open&&last.gate.open&&has('gate_changed',d=>d.open)&&x(initial)<initial.gate.position[0]&&x(last)>last.gate.position[0]+0.2;
  case 'cover':return last.outcome==='none'&&has('shot_resolved',d=>d.source==='emitter'&&d.hit==='cover');
  case 'land':return initial.avatar.supportSurface==='upper'&&last.avatar.supportSurface==='lower'&&has('contact_changed',d=>d.objectId===null);
  case 'checkpoint':return last.checkpoint.id==='upper'&&has('checkpoint_registered',d=>d.id==='upper');
  case 'dual':return !initial.door.passable&&last.plates.A.active&&last.plates.B.active&&last.door.passable&&has('door_state_changed');
  case 'timed':return !initial.gate.passable&&has('gate_crossed')&&x(last)>7.9;
  case 'amber':return !initial.keys.amber.collected&&last.keys.amber.collected&&last.inventory.amber===1&&has('inventory_changed');
  case 'craft':return initial.inventory.ore===1&&initial.inventory.fiber===1&&last.inventory.kit===1&&last.inventory.ore===0&&last.inventory.fiber===0&&has('kit_crafted');
  case 'retry':return last.attemptId===initial.attemptId+1&&last.outcome==='none'&&last.checkpoint.id==='upper'&&has('outcome_changed',d=>d.cause==='upper_trap')&&has('attempt_restarted');
  case 'shot':return !initial.target.disabled&&last.target.disabled&&has('shot_resolved',d=>d.source==='avatar'&&d.hit==='target');
  case 'occlusion':return !initial.sample.collected&&!last.sample.collected&&last.inventory.sample===0&&x(last)>x(initial)+0.12&&x(last)<0.82&&!has('inventory_changed');
  case 'bridge':return initial.bridge.extended&&!last.bridge.extended&&last.avatar.supportSurface==='lower'&&has('bridge_changed');
  default:throw Error(key)}}
const motionPath=(set,t)=>join(out,'captures',set,t.id,'capture.json');
async function capture(browser,set,t){const path=motionPath(set,t);if(existsSync(path))return;
  if(set==='generated')await stage(t);const dir=folder(set,t),server=await serveReference(0,dir);let page;
  try{let errors;({page,errors}=await enter(browser,server,set,t,true));const body=await page.locator('body').innerText();
    if(set==='reference'){assert.equal(new URL(page.url()).searchParams.get('task'),t.id);const visible=t.family==='workshop'?({A07:'Timing Bay',C06:'Assembly Bay',C10:'Bridge Bay'})[t.id]:t.id;assert(body.toLowerCase().includes(visible.toLowerCase()),`wrong HUD: ${t.id} ${body}`)}
    else assert.equal((await json(join(dir,t.id+'.json'))).id,t.id);
    const [scenario,meaning,input,begin,key]=configs[t.id],plan=await json(here('pilot/'+t.evaluator));assert(plan.scenarios.some(s=>s.id===scenario));
    const snap=()=>page.evaluate(()=>({...window.__gameTest.getSnapshot(),browserMs:performance.now()})),cdp=await page.context().newCDPSession(page);
    const take=async()=>Buffer.from((await cdp.send('Page.captureScreenshot',{format:'png',fromSurface:true})).data,'base64');
    const artifactVersion=await artifactDigest(dir)+(set==='reference'?'/'+t.id:'');
    const record={id:t.id,set,source:rel(dir),artifactVersion,browserVersion:browser.version(),url:page.url(),entryText:body,clock:'paused Playwright virtual clock',viewport:[960,720],scenario,meaning,input,begin,key,started:new Date().toISOString(),trials:[],errors};
    for(let trial=0;trial<3;trial++){
      const keysFrom=await page.evaluate(()=>window.localKeys.length);assert((await page.evaluate(s=>window.__gameTest.loadScenario(s),scenario)).ok);
      const initial=await snap(),cursor=await page.evaluate(()=>window.__gameTest.getEvents(-1).at(-1)?.sequence??-1);
      const frames=[],screenTimes=Array.from({length:6},(_,i)=>begin+48*i);const end=Math.max(input.at(-1)[0]+50,screenTimes.at(-1)+50,key==='dual'?2550:0);
      const times=[...new Set([...input.map(r=>r[0]),...screenTimes,end])].sort((a,b)=>a-b);let previous=0;
      for(const ms of times){if(ms>previous)await page.clock.runFor(ms-previous);previous=ms;
        for(const [,op] of input.filter(r=>r[0]===ms)){if(op[0]==='+')await page.keyboard.down(op.slice(1));else if(op[0]==='-')await page.keyboard.up(op.slice(1));else await page.keyboard.press(op)}
        if(screenTimes.includes(ms)){const state=await snap();let file,digest;
          if(trial===0){file=join(dirname(path),`motion-${String(frames.length).padStart(2,'0')}.png`);const bytes=await take();assert.equal((await snap()).tick,state.tick);await mkdir(dirname(file),{recursive:true});await writeFile(file,bytes);digest=sha(bytes)}
          frames.push({ms,state,...(file?{file,sha256:digest}:{})});}}
      const last=await snap(),events=await page.evaluate(c=>window.__gameTest.getEvents(c),cursor),inputs=await page.evaluate(n=>window.localKeys.slice(n),keysFrom);
      assert(inputs.length&&inputs.every(e=>e.trusted));record.trials.push({initial,last,frames,events,inputs,observed:milestone(key,initial,last,events,frames)});
    }
    record.finished=new Date().toISOString();await save(path,record);console.log('capture',set,t.id,record.trials.map(r=>+r.observed).join(''),errors);
  }finally{await page?.close();await server.close()}}
async function collectClips(){const browser=await browse(),fail=[];try{for(const set of sets)for(const t of tasks.filter(t=>fits(set,t)))try{await capture(browser,set,t)}catch(e){console.error(set,t.id,e);fail.push(t.id)}}finally{await browser.close()}assert.deepEqual(fail,[])}
if(process.argv[2]==='capture')await collectClips();

// Extra native control pairs where the library's checks do not save both arm outcomes.
// References use the explicit task selector; generated packages are separately staged and never substituted.
const extraPairs={
 A06:[['one_key_at_matching_lock','press E at lower lock with one amber key','first spend opens lower lock'],['same','repeat E without moving after the spend','empty inventory; lower stays open; upper remains locked']],
 A08:[['low_cover','wait behind cover on the low floor','pulse stopped at cover'],['upper_exposed','wait one pulse at the same horizontal position upstairs','pulse hits avatar; failure']],
 C01:[['box_on_A_before_B','step onto upper B, then leave before threshold','gate remains closed after release'],['box_on_A_before_B','stay on upper B with box on lower A','gate opens after dual hold']],
 C02:[['box_on_A_before_B','step onto flat B, then leave before threshold','gate remains closed after release'],['box_on_A_before_B','stay on flat B with box on A','gate opens after dual hold']],
 C06:[['bench_with_ore','press E at bench with only ore','ore retained; no kit'],['bench_ready','press E at bench with ore and fiber','both materials consumed; one kit']],
 C08:[['blocked_shot','fire from low position','cover hit; target remains enabled'],['elevated_shot','fire above cover','target hit and disabled']],
 A07:[['gate_approach','open gate and move immediately','walked past the upper gate'],['gate_approach','open gate, wait for expiry, then walk toward it','closed gate stops the approach']],
};
const extraPath=(set,t)=>join(out,'comparisons',set,t.id,'comparison.json');
async function extra(browser,set,t){const file=extraPath(set,t);if(existsSync(file))return;if(set==='generated')await stage(t);
 const dir=folder(set,t),server=await serveReference(0,dir);let page;try{let errors;({page,errors}=await enter(browser,server,set,t,true));
 const rec={id:t.id,set,artifactVersion:await artifactDigest(dir)+(set==='reference'?'/'+t.id:''),browserVersion:browser.version(),url:page.url(),clock:'controlled',title:await page.title(),arms:[],errors};
 const cdp=await page.context().newCDPSession(page), snap=()=>page.evaluate(()=>({...window.__gameTest.getSnapshot(),browserMs:performance.now()}));
 async function frame(name){const f=join(dirname(file),name+'.png'),bytes=Buffer.from((await cdp.send('Page.captureScreenshot',{format:'png'})).data,'base64');await mkdir(dirname(f),{recursive:true});await writeFile(f,bytes);return {file:f,sha256:sha(bytes),state:await snap()}}
 rec.entry=await frame('entry');let i=0;for(const [scenario,action,outcome] of extraPairs[t.id]){
 if(scenario!=='same')assert((await page.evaluate(s=>window.__gameTest.loadScenario(s),scenario)).ok);const before=await snap(),cursor=await page.evaluate(()=>window.__gameTest.getEvents(-1).at(-1)?.sequence??-1),from=await page.evaluate(()=>window.localKeys.length);
 const run=ms=>page.clock.runFor(ms),hold=async(k,time)=>{await page.keyboard.down(k);await run(time);await page.keyboard.up(k)};
 if(t.id==='A07'){await page.keyboard.press('e');await run(i?2200:66);await hold('d',1216)}
 if(t.id==='A08')await run(1616);
 if(['A06','C06','C08'].includes(t.id)){await page.keyboard.press(t.id==='C08'?'Space':'e');await run(80)}
 if(['C01','C02'].includes(t.id)){await hold('d',288);await run(350);if(!i)await hold('a',288);await run(2300)}
 const image=await frame('arm-'+i),s=image.state,ev=await page.evaluate(c=>window.__gameTest.getEvents(c),cursor),inputs=await page.evaluate(n=>window.localKeys.slice(n),from);
 const has=(n,fn=()=>true)=>ev.some(e=>e.type===n&&fn(e.data));let verified=false;
 switch(t.id){case 'A07':verified=has('gate_changed',d=>d.open)&&s.avatar.supportSurface?.startsWith('upper')&&(i?has('gate_changed',d=>!d.open)&&!s.gate.open&&s.avatar.position[0]<s.gate.position[0]&&s.avatar.position[0]>before.avatar.position[0]+0.3:s.gate.open&&s.avatar.position[0]>s.gate.position[0]+0.2);break;
 case 'A06':verified=before.inventory.amber===(i?0:1)&&s.inventory.amber===0&&s.doors.lower.passable&&s.doors.upper.locked&&has('door_state_changed')===!i;break;
 case 'A08':verified=has('shot_resolved',d=>d.hit===(i?'avatar':'cover'))&&s.outcome===(i?'failure':'none');break;
 case 'C01':case 'C02':verified=has('contact_changed',d=>(d.plate==='B'||d.plateId==='B')&&d.active===true)&&s.plates.A.active&&s.plates.B.active===Boolean(i)&&s.door.passable===Boolean(i);break;
 case 'C06':verified=before.inventory.ore===1&&before.inventory.fiber===i&&s.inventory.kit===i&&s.inventory.ore===1-i&&s.inventory.fiber===0&&has('kit_crafted')===Boolean(i);break;
 case 'C08':verified=has('shot_resolved',d=>d.hit===(i?'target':'cover'))&&s.target.disabled===Boolean(i);break;}
 rec.arms.push({scenario,action,outcome,verified:Boolean(verified),before,image,events:ev,inputs});i++}
 await save(file,rec);console.log('contrast',set,t.id,rec.arms.map(a=>Number(a.verified)).join(''));
 }finally{await page?.close();await server.close()}}
if(process.argv[2]==='compare'){const b=await browse();try{for(const set of sets)for(const t of tasks.filter(t=>fits(set,t)&&extraPairs[t.id]))await extra(b,set,t)}finally{await b.close()}}

const cards={},packs=['plates','routes','recovery-workshop','spatial-rescue'];for(const group of packs)for(const c of (await json(here('pilot/experience/'+group+'.json'))).tasks)cards[c.id]={...c,group};
const selectedPairs={
 A01:[['plate_contact/contact','push crate across lower A','physical contact activated A'],['wrong_height/different-height','push across projected A on upper support','lower A remained inactive']],
 A02:[['plate_contact/contact','push directly onto A','plate activated on contact'],['no_contact_no_trigger/near-miss','push past with lateral clearance','no activation']],
 A03:[['actual_support/upper-dock','board and ride to high dock','avatar reached upper dock'],['no_remote_carry/after-departure','remain on ledge while lift leaves','avatar stayed on lower ledge']],
 A04:[['climb_continuously/top','walk up the ramp from below','upper support reached'],['fall_to_lower/landed','walk laterally out from mid-slope','landed on lower support and could move']],
 A05:[['collect_once/single-pickup','press E beside sample; press again','exactly one sample held'],['reject_other_floor/directly-below-after','press E directly underneath','no pickup']],
 A09:[['drop_and_land/landed','walk off the high ledge','landed and moved on low support'],['reject_reverse/under-ledge','walk back under the ledge from below','remained on lower deck']],
 A10:[['lower_checkpoint/lower-saved','move into marker from lower floor','lower checkpoint registered'],['upper_checkpoint/upper-saved','move into marker from upper floor','upper checkpoint registered']],
 C03:[['pass_during_window/avatar-past-gate','move during the high-dock gate window','crossed the gate'],['blocks_when_closed_again/gate-blocks-late-input','move after the window closes','blocked on the approach side before the next window']],
 C05:[['reject_wrong_color/wrong-key','use blue key at upper lock','upper lock remained closed; blue key not consumed'],['unlock_correct_and_cross/past-upper-lock','use amber key then walk through','upper door crossed']],
 C07:[['upper_trap_restart/trap-hit','walk into upper trap','upper trap caused failure'],['lower_trap_not_upper/safe-above-trap','walk above lower trap','no failure on upper safe lane']],
 C09:[['reject_occluded/occluded-after','press E on the obstructed side','sample not collected'],['collect_by_detour/picked-up-after-detour','walk around partition then press E','sample collected']],
 C10:[['retracted_bridge_has_no_support/lower-floor-after-gap','walk into retracted span','fell to lower floor'],['reroute_to_exit/alternate-route-exit','take west descent then east ascent after retraction','arrived at exit; separate default-entry journey']],
};
const sceneOrder={A01:['plate_contact/contact','wrong_height/different-height'],A02:['plate_contact/contact','no_contact_no_trigger/near-miss'],A03:['platform_feedback/low-dock','platform_feedback/high-dock'],A04:['slope_feedback/before','climb_continuously/top'],A05:['pickup_feedback/sample-present','pickup_feedback/sample-removed'],A06:['reject_cross_level/projected-locks','reject_cross_level/only-lower-open'],A07:['gate_feedback/gate-closed','cross_open_gate/crossed-gate'],A08:['pulse_feedback/before-pulse','pulse_feedback/pulse-hit'],A09:['ledge_feedback/before','drop_and_land/landed'],A10:['upper_checkpoint/upper-saved','fall_and_retry_upper/fall','fall_and_retry_upper/retry'],C01:['finish/crate-on-lower-plate','finish/upper-plate','finish/victory'],C02:['finish/crate-on-lower-plate','finish/upper-plate','finish/victory'],C03:['finish/boarded','finish/upper-dock','finish/victory'],C05:['pickup_unique/key-present','finish/matching-lock-open','finish/exit'],C06:['inventory_feedback/before-crafting','inventory_feedback/after-crafting','craft_and_deliver/ore-picked-up'],C07:['upper_trap_restart/trap-hit','upper_trap_restart/retry'],C08:['target_feedback/before','target_feedback/after','finish_shooting/exit-reached'],C09:['reject_occluded/occluded-before','collect_by_detour/picked-up-after-detour','finish/victory'],C10:['reroute_to_exit/bridge-retracted','reroute_to_exit/lower-detour','reroute_to_exit/alternate-route-exit'],C12:['finish_after_retry/power-on','finish_after_retry/retry','finish_after_retry/victory','upper_trap_restart/retry']};
const rubricPath='pilot/evaluator/p04-experience-v0.2.json',rubric=await json(here(rubricPath));
const familyArchive={'dual-plates':'pressure-plate-pairs-001/pairs','moving-platform':'moving-platform-001/profiles','keys-and-resources':'keys-001/calibration',checkpoints:'checkpoints-001/calibration','spatial-pickup':'spatial-pickup-001/calibration','static-traversal':'static-traversal-001/calibration','line-of-fire':'line-of-fire-001/calibration',workshop:'workshop-001/calibration'};
const archiveC12='baselines/c12/codex-001/evidence/report.json';
async function readRun(set,t){const r=await json(receipt(set,t)),p=here(r.report);assert.equal(await hash(p),r.sha256);const report=await json(p);validateReport(report);assert.equal(report.taskId,t.id);assert.equal(report.artifactVersion,r.artifactVersion);return {r,p,report}}
const splitCase=id=>id.split('/')[0], strip=s=>s.replace(/\.png$/,'');
async function packetFor(set,t){const {r,p,report}=await readRun(set,t),capFile=motionPath(set,t),cap=await json(capFile),c=cards[t.id];assert.equal(cap.id,t.id);assert.equal(cap.artifactVersion,r.artifactVersion);assert.deepEqual(cap.errors,[]);
 const extra=extraPairs[t.id]?await json(extraPath(set,t)):null;if(extra){assert.equal(extra.artifactVersion,r.artifactVersion);assert.equal(extra.id,t.id);assert.deepEqual(extra.errors,[])}
 const packet={id:t.id,artifactVersion:r.artifactVersion,frames:[],notes:[],pairEvidence:{}},evidence=[];
 async function add(file,hashValue,kind,phase,source,props={}){const raw=await readFile(file);assert.equal(sha(raw),hashValue);const {width,height}=PNG.sync.read(raw);assert(width>=100&&height>=100);packet.frames.push({file,kind,phase,...props});evidence.push({id:t.id,set,artifactVersion:r.artifactVersion,phase,kind,file:rel(file),sha256:hashValue,width,height,source,...props});}
 let imageReport=report,imageRoot=p,provenance='fresh evaluator';
 if(set==='generated'&&t.id==='C12'){imageRoot=here(archiveC12);imageReport=await json(imageRoot);const visual=await json(here(generated.C12+'/visual-review.json'));assert.equal(await hash(imageRoot),visual.runReportDigest);assert.equal(imageReport.taskId,t.id);assert.equal(imageReport.artifactVersion,r.artifactVersion);provenance='archived evaluator (C12 exact build; raw report bound to visual review)'}
 const frames=Object.fromEntries(imageReport.evidence.filter(e=>e.id.endsWith('.png')).map(e=>[strip(e.id),e]));
 const addEval=async(name,kind)=>{const e=frames[name];if(!e)return false;const row=imageReport.cases.find(c=>c.caseId===splitCase(name));assert(row.evidenceRefs.includes(e.id));await add(join(dirname(imageRoot),e.storagePath),e.contentDigest,kind,name.replaceAll('/',' · '),{type:provenance,report:rel(imageRoot),evidenceId:e.id,caseStatus:row.status,tick:e.simulationTick,ms:e.browserMonotonicMs});return true;};
 if(!await addEval('launch/entry','entry')){assert(extra);await add(extra.entry.file,extra.entry.sha256,'entry','normal playable entry',{type:'fresh independent CDP capture',record:rel(extraPath(set,t)),pointer:'/entry'})}
 for(const name of sceneOrder[t.id])await addEval(name,'scene');
 if(packet.frames.filter(f=>f.kind==='scene').length<2&&extra){for(const [i,a] of extra.arms.entries())await add(a.image.file,a.image.sha256,'scene','local comparison state '+(i+1),{type:'fresh controlled setup',record:rel(extraPath(set,t)),pointer:`/arms/${i}/image`})}
 const trial=cap.trials[0];for(const [i,f] of trial.frames.entries()){await add(f.file,f.sha256,'motion',`${cap.scenario}: ${cap.meaning}; t=${f.state.tick}, sample ${i+1}`,{type:'fresh dense CDP frame',record:rel(capFile),pointer:`/trials/0/frames/${i}`,attempt:f.state.attemptId,ms:f.ms},{tick:f.state.tick,series:`${t.id}-${set}-local-1`})}
 const pair=[];
 if(extra){for(const [i,a] of extra.arms.entries()){const phase='controlled arm '+(i+1)+': '+a.action;await add(a.image.file,a.image.sha256,'contrast',phase,{type:'fresh controlled outcome',record:rel(extraPath(set,t)),pointer:`/arms/${i}/image`,verified:a.verified});if(a.verified)pair.push({phase,action:a.action,outcome:a.outcome,condition:a.scenario,source:'script'})}}
 else for(const [name,action,outcome] of selectedPairs[t.id]??[]){if(await addEval(name,'contrast')&&imageReport.cases.find(c=>c.caseId===splitCase(name)).status==='pass')pair.push({phase:name.replaceAll('/',' · '),action,outcome,condition:(await json(here('pilot/'+t.evaluator))).cases.find(c=>c.id===splitCase(name)).scenario,source:'script'})}
 if(pair.length===2)packet.pairEvidence.choice=pair;
 packet.notes=[set==='reference'?'REFERENCE primary layout, not a generated submission.':t.id==='C12'?'GENERATED Codex-001; archived graded-build scenes and fresh local clip are separate sessions.':'GENERATED with ASSISTED REPAIR (high-repair-001), not the unrepaired submission or guide fresh cohort.',`Frozen build ${r.artifactVersion}; replay ${r.report}; ${cap.browserVersion}; clip: ${cap.meaning}.`,
 `Focus (question, not verdict): ${c.focus}`,`Clip: six viewport PNGs, nominal 48 virtual ms apart; read actual simulation ticks from phase. Same public scenario, first of 3 scripted trials. ${cap.trials.filter(x=>x.observed).length}/3 observed the specified local milestone.`,
 pair.length===2?'Two controlled contrast outcomes (not independent player choices): '+pair.map(a=>a.action+' → '+a.outcome).join('; '):'No complete matched controlled choice pair in packet. Do not infer choices.',
 'Separate case pages and authored setups are not one continuous journey. Entry is normal playable entry. Event screenshots may be viewport or canvas crops; do not equate a crop to a camera move. No player learning, pacing preference or voluntary continuation score.'];
 return {packet,evidence};}
async function bundle(){assert(!existsSync(join(out,'llm-index.json'))&&!existsSync(join(out,'llm-index-generated.json')),'Refusing to rewrite submitted packets. Use report/check for read-only ingestion.');for(const set of sets){const index=[],provenance=[];for(const t of tasks.filter(t=>fits(set,t))){const {packet,evidence}=await packetFor(set,t);await save(join(out,'packets',set,t.id+'.json'),packet);index.push({id:t.id,frames:packet.frames.map(({file,kind,phase})=>({file,kind,phase})),notes:packet.notes});provenance.push(...evidence)}
 await save(join(out,`provenance-${set}.json`),provenance);await save(join(out,set==='reference'?'llm-index.json':'llm-index-generated.json'),index);console.log('bundle',set,index.length,provenance.length)}}
if(process.argv[2]==='bundle')await bundle();

const M='measured with cited evidence',P='partial evidence not scored',U='unknown',N='N/A',abbr={[M]:'M',[P]:'P',[U]:'U',[N]:'N/A'};
const counts=list=>list.reduce((v,s)=>(v[s]=(v[s]??0)+1,v),{});
function descendants(v,path=''){if(!v||typeof v!=='object')return [];return [[path,v],...Object.entries(v).flatMap(([k,x])=>descendants(x,path+'/'+k))]}
function archiveSources(t,version,family){const layouts=guide.references.layoutsByTask.flatMap((g,i)=>g.taskId===t.id?[{path:guidePath,pointer:'/references/layoutsByTask/'+i,layout:g.layout,reports:g.reports.map(r=>({...r,sameArtifact:r.artifactVersion===version}))}]:[]);
 const file='experiments/'+familyArchive[t.family]+'.json';const records=descendants(family).filter(([,v])=>v.taskId===t.id&&v.runId===t.id||[v.task3D,v.task2D].includes(t.id));assert(records.length,t.id+' family archive');
 return {scope:'layouts and family are historical REFERENCES only, never qualification for a generated artifact; each generatedCohorts row is a separate submission',layouts,family:records.map(([pointer,v])=>({path:file,pointer,artifactVersion:v.artifactVersion??(v.task3D===t.id?v.artifact3D:v.artifact2D),reportSha256:v.reportSha256??null})),
 generatedCohorts:['archived','fresh'].flatMap(cohort=>guide.paired[cohort].results.flatMap((g,i)=>g.taskId===t.id?[{cohort,id:g.id,artifactVersion:g.artifactVersion,profileCStrict:g.profiles.C.strictTaskSuccess,path:guidePath,pointer:`/paired/${cohort}/results/${i}`,sameArtifact:g.artifactVersion===version}]:[]))};}
async function auditReplay(path){const r=await json(path);assert.equal(await hash(here(r.report)),r.sha256);const raw=await json(here(r.report));validateReport(raw);const contract=await json(here('pilot/evaluator/'+r.id+'.json'));
 assert.equal(raw.taskId,r.id);assert.equal(raw.artifactVersion,r.artifactVersion);assert.deepEqual(raw.cases.map(c=>c.caseId),contract.cases.map(c=>c.id));
 const lookup=new Map(raw.evidence.map(e=>[e.id,e]));assert.equal(lookup.size,raw.evidence.length);
 for(const e of raw.evidence){assert.equal(await hash(resolve(dirname(here(r.report)),e.storagePath)),e.contentDigest,r.id+' '+e.id)}
 const cases=[];for(const row of raw.cases){assert(row.evidenceRefs.every(id=>lookup.has(id)));const spec=contract.cases.find(c=>c.id===row.caseId),e=lookup.get(row.caseId+'/trace.json');let details=null;
 if(e){const trace=await json(resolve(dirname(here(r.report)),e.storagePath));assert.equal(trace.caseId,row.caseId);assert.equal(trace.scenarioId,spec.scenario);
 const evs=trace.stateEvents,states=trace.trace,inputs=trace.inputs.filter(e=>['keydown','keyup'].includes(e.type)),same=states.filter(s=>s.attemptId===states.at(-1)?.attemptId),end=states.at(-1);
 details={trace:rel(resolve(dirname(here(r.report)),e.storagePath)),sha256:e.contentDigest,sampleCount:states.length,traceWallMs:trace.elapsedMs,clock:trace.notes.replayClock??'real',nativeKeyEvents:inputs.length,trustedKeyEvents:inputs.filter(e=>e.trusted).length,keyDowns:counts(inputs.filter(e=>e.type==='keydown').map(e=>e.code)),eventTypes:counts(evs.map(e=>e.type)),lastAttemptTickRange:same.length?[same[0].tick,end.tick]:null,finalOutcome:end?.outcome??null,journeyElapsedMs:trace.notes.journeyElapsedMs??null,errors:[...trace.pageErrors,...trace.resourceErrors]};}
 cases.push({id:row.caseId,stage:spec.stage,scenario:spec.scenario,type:spec.caseType??null,status:row.status,reason:row.reason,details})}
 return {path:rel(path),report:r.report,sha256:r.sha256,artifactVersion:r.artifactVersion,browser:raw.browserVersion,evaluatorVersion:raw.evaluatorVersion,started:r.started,finished:r.finished,exitCode:r.exitCode,cases,counts:counts(cases.map(c=>c.status)),journeys:raw.summary.journeys};}
const itemsFor=({t,card,run,ret,cap,packet,frames,soaks,plan})=>{
 const best=ret??run,canonical=plan.cases.filter(x=>card.cases.includes(x.id));
 const citeCases=(selected)=>[...new Set(selected)].map(n=>{const b=best.cases.find(x=>x.id===n);return b?.details?b.details.trace:best.report+'#case='+n});
 const rawCases=citeCases(canonical.map(c=>c.id));const art=frames.filter(f=>f.kind==='scene'),motions=frames.filter(f=>f.kind==='motion');const imgCites=f=>[...new Set(f.map(v=>v.file))];
 const exact=soaks?.at(-1),goodSoak=exact?.wallMs>=600000&&exact.errors.length===0,soakPaths=soaks?.map(s=>s.path)??[];
 const completed=cap.trials.filter(x=>x.observed).length,capRef=rel(motionPath(cap.set,t));const win=canonical.filter(c=>c.stage==='journey'||c.caseType==='recovery');
 const recAttempts=exact?.cycles.filter(c=>c.kind==='expiry-block-reopen-cross').length??0,normal=exact?.cycles.filter(c=>c.kind==='ordinary-cross').length??0;
 const mix=packet.pairEvidence.choice?.length===2;const clipUnique=new Set(motions.map(f=>f.sha256)).size;
 const label=(status,context,reason,citations,raw=null)=>({status,context,reason,citations:[...new Set(citations)],raw,score:null});
 const defs=[
 label(P,card.focus,'Normal playable entry is captured; visual attraction requires an independent judge.',imgCites(frames.filter(f=>f.kind==='entry'))),
 label(art.length>=2?P:U,card.visual.scene+' '+card.visual.readability,'Compare distinct authored stages, not isolated pixel counts. No independent art judgment.',imgCites(art),{stageImages:art.length}),
 label(P,card.visual.motion,'Only the named short action is sampled; motion quality is not inferred from tick progression or changing bytes.'+(clipUnique<3?' Only two distinct images; not a qualifying motion sequence for the current judge.':''),[capRef,...imgCites(motions)],{action:cap.meaning,ticks:motions.map(f=>f.tick),distinctPngs:clipUnique}),
 label(P,card.choices.join(' ↔ '),mix?'Both controlled outcomes have trace or state support; not autonomous choices or perceived agency.':'Individual tested actions only; no matched post-retry switch-on versus switch-off pair. Do not score the comparison.',[...imgCites(frames.filter(f=>f.kind==='contrast')),...rawCases],{verifiedPair:mix}),
 label(P,card.recovery,'Required local and default scenarios are identified separately. Native inputs, ticks and outcomes are observed, not player-rated tension; setup, pure waiting and productive preparation are not interchangeable.',[...rawCases,...soakPaths]),
 label(U,card.strategy.baseline+' → '+card.strategy.adjustment+' '+card.strategy.outcome,'No player-originated strategy revision with a comparable baseline and independent replay of that revision. The cited plan describes the missing test, not an achievement.',['pilot/experience/'+card.group+'.json#'+t.id]),
 label(goodSoak?M:P,`${cap.meaning} — continuous, real-clock runtime on one unchanged page.`,goodSoak?'A07 local gate exercise ran for the full real-clock window with continuous ticks, native inputs and no scenario loads. Not P04 cargo stability or a subjective score.':exact?'Bounded real-clock sample only; the planned 600-second window was not verified. A harness stop is not a game crash.':'Short case pages and virtual-time repetitions are not a 600-second real-clock stability session. Do not sum their elapsed times.',exact?soakPaths:[capRef,best.report],exact?{realWallMs:exact.wallMs,completeCycles:exact.cycles.length,errors:exact.errors}:null),
 label(normal>=10?M:P,(t.tier==='atom'?'Local mechanism, not a delivery: ':'Local substep versus contract journey: ')+cap.meaning,normal>=10?'Same-page, normal-entry A07 ordinary crossings verified from the approach through the open gate and back. A raw count of local crossings; no freight or P04 points.':'Three scripted trials reloaded the specified public local setup. They measure repeatability of this substep, not ten complete normal-entry cycles; do not count a combination substep as a finished journey.',[capRef,...citeCases(win.map(c=>c.id)),...soakPaths],{localTrials:3,observed:completed,...(exact&&{samePageOrdinaryCrossings:normal})}),
 label(recAttempts>=10?M:P,card.recovery,recAttempts>=10?'A07 local missed-window recovery: closed-gate pressure, return to switch, re-open and physical crossing. Fall and retry is not this atom’s task; no P04 two-route recovery score.':'Controlled negatives, alternative setups or a single recovery are partial evidence at most. No ten verified same-page local recovery cycles; do not splice separate trials into a rescue.',[capRef,...rawCases,...soakPaths],exact?{samePageExpiryRecoveries:recAttempts}:null),
 label(N,card.continuation.description,'A/C has no neutral post-completion continue-or-quit sampling. Scripted trials and retries supply no numerator or denominator.',['pilot/experience/'+card.group+'.json#'+t.id]),
 label(N,card.continuation.description,'No optional continuation phase at this tier; key holds, waiting and scripted recovery are not voluntary active time.',['pilot/experience/'+card.group+'.json#'+t.id])];
 return rubric.items.map(({id,weight,dimension},i)=>({id,weight,dimension,...defs[i]}));};
const dt=path=>relative(docs,here(path));const link=(text,path)=>`[${text}](${dt(path)})`;const bar=s=>s.replaceAll('|','\\|').replaceAll('\n',' ');
const packetFile=(set,id)=>join(out,'packets',set,id+'.json');const indexFile=set=>join(out,set==='reference'?'llm-index.json':'llm-index-generated.json');
const sealFile=join(out,'submitted-sha256.json');
async function sealValue(){const files={};for(const set of sets)for(const f of [indexFile(set),join(out,`provenance-${set}.json`),...tasks.filter(t=>fits(set,t)).map(t=>packetFile(set,t.id))])files[rel(f)]=await hash(f);return files;}
async function checkSeal(){assert.deepEqual(await sealValue(),await json(sealFile),'Submitted packet or provenance changed; refuse ingestion')}
if(process.argv[2]==='seal'){if(existsSync(sealFile))await checkSeal();else await writeFile(sealFile,JSON.stringify(await sealValue(),null,2)+'\n',{flag:'wx'});console.log('sealed packet and index digests')}
const judgeFile=(set,id)=>here(`runs/pwb-exp-dec06/final-judges/${set}/${id}.json`);
const minRefs=[1,2,4,2,2,3],kinds=['entry','scene','motion','contrast','contrast','contrast'];
async function ingest(set,p,items){const path=judgeFile(set,p.id),packetHash=await hash(packetFile(set,p.id)),meta={path:rel(path),packetSha256:packetHash,state:'pending',graded:0};if(!existsSync(path))return meta;
 try{const bytes=await readFile(path),j=JSON.parse(bytes);meta.sha256=sha(bytes);assert.equal(j.id,p.id);assert.equal(j.artifactVersion,p.artifactVersion);assert.equal(j.model,'qwen4-max');assert.equal(j.judgeVersion,'experience-judge-2');assert.equal(j.rubricVersion,'experience-cards-1');
 const names=rubric.items.slice(0,6).map(i=>i.id);assert.deepEqual(j.items.map(i=>i.id),names);assert(Array.isArray(j.requests));const lookup=new Map(j.requests.map(r=>[r.item,r]));assert.equal(lookup.size,j.requests.length);const byRef={};
 for(const [ref,x] of Object.entries(j.evidenceIndex)){const frame=p.frames[x.packetIndex];assert(frame&&Number.isInteger(x.packetIndex)&&ref==='F'+String(x.packetIndex+1).padStart(3,'0'));assert.equal(await hash(frame.file),x.sha256);byRef[ref]=frame;}
 const all=new Set();for(const r of j.requests){const pos=names.indexOf(r.item);assert(pos>=0);assert(r.frames.length>=minRefs[pos]&&new Set(r.frames).size===r.frames.length);for(const f of r.frames){assert.equal(byRef[f]?.kind,kinds[pos]);all.add(f)}
 if(pos>=3)assert(pos===3?p.pairEvidence.choice?.length===2:pos===4?p.pairEvidence.pacing?.length===2:p.strategy?.validComparison===true,'no evidence for requested comparison');}
 assert.deepEqual([...all].sort(),Object.keys(byRef).sort());const updates=[];
 for(const [i,row] of j.items.entries()){assert([null,0,1,2,3,4].includes(row.level));assert.equal(typeof row.reason,'string');assert(row.reason.trim().length&&Array.isArray(row.frames)&&new Set(row.frames).size===row.frames.length);const req=lookup.get(row.id);
 assert(row.frames.every(f=>req?.frames.includes(f)));assert((row.reason.match(/F\d+/g)??[]).every(f=>row.frames.includes(f))||row.level===null);
 if(row.level!==null){assert(req&&!req.validationFailure&&typeof req.requestId==='string'&&req.requestId.trim()&&row.frames.length>=minRefs[i]);
 if(i===1)assert(new Set(row.frames.map(f=>j.evidenceIndex[f].sha256)).size>=2);
 if(i===2){let ok=false;for(let a=0;a<=req.frames.length-4;a++){const chain=req.frames.slice(a,a+4),m=chain.map(f=>byRef[f]);if(chain.every(f=>row.frames.includes(f))&&m.every((f,k)=>f.series&&f.series===m[0].series&&(!k||f.tick>m[k-1].tick&&f.tick-m[k-1].tick<=6))&&new Set(req.frames.map(f=>j.evidenceIndex[f].sha256)).size>=3)ok=true}assert(ok,'no dense cited motion chain')}
 if(i===3)assert.deepEqual(new Set(row.frames.map(f=>byRef[f].phase)),new Set(p.pairEvidence.choice.map(a=>a.phase)));
 }
 const cited=row.frames.map(f=>({ref:f,file:rel(byRef[f].file),sha256:j.evidenceIndex[f].sha256}));updates.push({id:row.id,level:row.level,reason:row.reason,cited,requestId:req?.requestId??null,disposition:req?.validationFailure?'invalid model answer isolated':row.level!==null?'validated item grade':req?'model abstained':'evidence gate: no model request'});}
 // Apply only after the whole receipt has passed the task/build/ordered-frame identity and score checks.
 for(const [i,v] of updates.entries()){const item=items[i];item.judgment=v;if(v.level===null)continue;item.status=M;item.score={kind:'model item level',level:v.level,scaleMax:4};item.reason=`Qwen ${v.level}/4: ${v.reason} Controlled evidence; a single model judgment, not human preference.`;item.citations=[rel(path),...v.cited.map(c=>c.file)];}
 Object.assign(meta,{state:'validated',model:j.model,judgeVersion:j.judgeVersion,rubricVersion:j.rubricVersion,graded:updates.filter(x=>x.level!==null).length,requests:j.requests.length,isolatedInvalid:updates.filter(x=>x.disposition.startsWith('invalid')).map(x=>x.id)});
 }catch(e){meta.state='rejected';meta.reason=String(e.message);console.error('REJECTED',set,p.id,meta.reason)}return meta;}
async function report(){const rows=[];for(const set of sets){const prov=await json(join(out,`provenance-${set}.json`));for(const t of tasks.filter(t=>fits(set,t))){
 const run=await auditReplay(receipt(set,t)),retFile=receipt(set,t).replace('.json','.retest.json'),ret=existsSync(retFile)?await auditReplay(retFile):null;
 const cap=await json(motionPath(set,t)),packet=await json(join(out,'packets',set,t.id+'.json')),frames=prov.filter(f=>f.id===t.id),card=cards[t.id],plan=await json(here('pilot/'+t.evaluator));
 const arch=archiveSources(t,run.artifactVersion,await json(here('experiments/'+familyArchive[t.family]+'.json')));const soaks=[];
 if(set==='generated'){if(t.id==='C12'){const vr=await json(here(generated.C12+'/visual-review.json')),ar=await json(here(archiveC12));assert.equal(ar.artifactVersion,run.artifactVersion);assert.equal(vr.runReportDigest,await hash(here(archiveC12)));arch.exactGenerated={kind:'archived generated Codex-001',path:archiveC12,sha256:vr.runReportDigest,artifactVersion:ar.artifactVersion,automated:counts(ar.cases.map(c=>c.status)),separateVisualReview:generated.C12+'/visual-review.json',generation:generated.C12+'/generation.json'};}else{const p='baselines/high-repair-001/results.json',records=(await json(here(p))).records,i=records.findIndex(r=>r.taskId===t.id),r=records[i];assert.equal(r.repairedArtifactVersion,run.artifactVersion);arch.exactGenerated={kind:'archived assisted repair; not original deadline outcome',path:p,pointer:'/records/'+i,sha256:await hash(here(p)),artifactVersion:r.repairedArtifactVersion,originalBuild:r.originalArtifactVersion,originalLaunch:r.originalLaunchStatus,automated:counts(r.cases.map(c=>c.automatedStatus)),afterVisualReview:counts(r.cases.map(c=>c.reviewedStatus))};}}
 if(set==='reference'&&t.id==='A07')for(const f of ['A07.json','A07-v2.json']){const p=join(out,'soak',f);if(existsSync(p)){const s=await json(p);assert.equal(s.artifactVersion,run.artifactVersion);soaks.push({...s,path:rel(p)})}}
 const builder=await json(here('pilot/'+t.builder)),items=itemsFor({t,card,run,ret,cap,packet,frames,soaks,plan}),judgment=await ingest(set,packet,items);
 rows.push({id:t.id,set,title:builder.title,tier:t.tier,family:t.family,dimension:t.dimension,artifactVersion:run.artifactVersion,source:cap.source,goal:builder.goal,artifactOrigin:set==='reference'?'reference':t.id==='C12'?'generated-codex-001':'generated-assisted-repair',
 sources:{builder:'pilot/'+t.builder,evaluator:'pilot/'+t.evaluator,experienceCard:'pilot/experience/'+card.group+'.json',rubric:rubricPath},archive:arch,firstRun:run,retest:ret,probe:{path:rel(motionPath(set,t)),sha256:await hash(motionPath(set,t)),scenario:cap.scenario,meaning:cap.meaning,localTrialResults:cap.trials.map(x=>x.observed)},
 choicePair:packet.pairEvidence.choice??null,frames,judgment,soaks:soaks.map(s=>({path:s.path,sha256:null,wallMs:s.wallMs,ordinary:s.cycles.filter(c=>c.kind==='ordinary-cross').length,recovered:s.cycles.filter(c=>c.kind==='expiry-block-reopen-cross').length,errors:s.errors})),items});
 for(const s of rows.at(-1).soaks)s.sha256=await hash(here(s.path));
 }}
 const report={schema:'local-experience-evidence/2',timestamp:new Date().toISOString(),rubric:rubricPath,rubricSha256:await hash(here(rubricPath)),collectorSha256:await hash(fileURLToPath(import.meta.url)),submittedFiles:await json(sealFile),referenceTaskCount:20,generatedComparators:3,scoring:'Validated external Qwen levels only, never a total; weights are P04 provenance, not awarded A/C points',rows};
 await save(join(docs,'results.json'),report);
 const ref=rows.filter(r=>r.set==='reference'),gen=rows.filter(r=>r.set==='generated'),short=r=>`${r.counts.pass??0}/${r.cases.length}`,gCounts=ref.flatMap(r=>r.archive.layouts.flatMap(g=>g.reports));
 const itemSummary=counts(ref.flatMap(r=>r.items.map(i=>i.status)));
 const text=['# A/C local experience evidence — 6 December 2026','',`**20 tasks; ${ref.length*11} reference item decisions.** ${Object.entries(itemSummary).map(([k,v])=>v+' '+k).join('; ')}. Three generated-build comparators are reported separately. This collector made no model calls. Externally obtained Qwen grades are individual levels (0–4) on the submitted evidence, not game totals.`,
 '',`Archived guide: ${gCounts.length} A/C layouts, ${gCounts.reduce((n,r)=>n+(r.caseCounts.pass??0),0)} passed checks, ${gCounts.reduce((n,r)=>n+r.journeys.passed,0)} passed scripted journeys. Fresh reference first pass: ${JSON.stringify(counts(ref.flatMap(r=>r.firstRun.cases.map(c=>c.status))))}; inspect each full retest separately. Each frozen build also received 3 controlled local trials; the first trial was captured at six adjacent instants. These are separate observations. A01 and C01 current primary artifact digests differ from the guide; never import its verdicts onto those bytes.`,
 '',`[Full item-by-task table](items.md) · [Machine results with per-case traces, source pointers and image SHA-256](results.json) · ${link('Collector source','scripts/experience/local-profiles.mjs')} · ${link('20-task reference batch',rel(join(out,'llm-index.json')))} · ${link('3 generated comparators',rel(join(out,'llm-index-generated.json')))}`,
 '',`## How to read the tables`,'','**M** = measured with cited evidence (a validated model item level or a scoped objective observation); **P** = partial evidence not scored; **U** = unknown (a necessary experiment is missing); **N/A** = no such construct at this tier. Counts in the replay columns are passed cases / scheduled cases, not experience ratings. A retest is another complete report; the first attempt remains visible. A screenshot timeout or an external visual review requirement is not a confirmed gameplay defect.','',
 '| Task | Mechanism sampled | Fresh replay | Retest | Local milestone | Controlled choice pair | Item detail |','|---|---|---:|---:|---:|---|---|'];
 const table=r=>`| ${r.id} | ${r.probe.meaning} | ${link(short(r.firstRun),r.firstRun.report)} | ${r.retest?link(short(r.retest),r.retest.report):'—'} | ${r.probe.localTrialResults.filter(Boolean).length}/3 | ${r.choicePair?'two verified arms':'not matched'} | [11 items](items.md#${r.set}-${r.id.toLowerCase()}) |`;
 text.push(...ref.map(table),'','### Generated comparators only','','A07 and C06 are **assisted repairs** of failed high-effort submissions, not the original submissions and not the guide’s independent fresh generated cohort. C12 is the frozen Codex-001 build. Build hashes are checked before mixing any frames of a single version. Other tasks have **no generated-build measurement in this run**, not a generated score of zero.','','| Task | Mechanism sampled | Fresh replay | Retest | Local milestone | Controlled choice pair | Item detail |','|---|---|---:|---:|---:|---|---|',...gen.map(table),'','### Runtime and limits','');
 const soak=ref.find(r=>r.id==='A07').soaks;for(const [i,s] of soak.entries())text.push(`- A07 reference ${i?'retest':'initial test'}: ${s.wallMs} ms wall time, ${s.ordinary} ordinary crossings and ${s.recovered} expiry-block-reopen crossings verified through return. ${s.errors.length?'Harness stopped; the gate had closed by the time the avatar was already back at the switch. This is not a confirmed game fault.':'Completed the real-clock protocol.'} ${link('Raw session',s.path)}.`);
 text.push('- Other tasks have no 10-minute real-clock result. Never add time across pages or count a local scenario load as a completed delivery. Learning requires an independently chosen change and a matched replay. Neither the reference nor generated controlled branches measure that.','- A08’s reference pulse clip captures a switch between only two distinct images. It supports a change-of-state observation, **not** a motion-quality grade. At a trap terminal a repeated tick is not extra motion. Local fixture comparisons do not establish a player’s perceived agency.','- Raw evidence is a single local-machine sample at 960×720 (some evaluator frames are element crops). The build hash covers artifact-directory bytes; the family reference server also resolves pinned Three.js and shared CSS from the checkout. No blind preference test, population estimate, or voluntary replay experiment.','',
 '### Reproduction and handoff','','From the PWB root with the locked dependencies installed and Chrome available (`CHROME_PATH` overrides the executable). The collector never calls an API. Its `replay` command calls the existing family evaluators in a staging cwd so they only write beneath the owned run tree. Replays and clips reuse existing receipts; use an empty owned run tree for a new batch. Do not combine different scratch generations.','', '```sh','node scripts/experience/local-profiles.mjs replay','node scripts/experience/local-profiles.mjs capture','node scripts/experience/local-profiles.mjs compare','node scripts/experience/local-profiles.mjs retest','node scripts/experience/local-profiles.mjs soak   # A07 corrected real-clock protocol, ~10 min','node scripts/experience/local-profiles.mjs bundle','node scripts/experience/local-profiles.mjs report','node scripts/experience/local-profiles.mjs check','```','','The simple batch indices use the requested absolute-path schema. For the local judge adapter, `runs/pwb-exp-dec06/local/packets/{reference,generated}/ID.json` also supplies the artifact version, series, actual ticks, and controlled pairs. `provenance-{reference,generated}.json` binds each image to artifact, task, source report or capture record, hash and dimensions. Repeated file entries with two roles are intentional; do not count them as independent frames. Source archives and locally observed outcomes stay separate in `results.json`.','');
 text.splice(text.indexOf('## How to read the tables'),0,'## Multimodal judgments (read-only receipt ingestion)','',...sets.flatMap(set=>{const rs=rows.filter(r=>r.set===set);return [`**${set}:** ${rs.filter(r=>r.judgment.state==='validated').length}/${rs.length} validated receipts; ${rs.reduce((n,r)=>n+r.judgment.graded,0)} non-null item levels.`, '', '| Task | First impression | Art | Motion | Control | Pacing | Learning | Receipt |','|---|---:|---:|---:|---:|---:|---:|---|',...rs.map(r=>`| ${r.id} | ${r.items.slice(0,6).map(i=>i.score?.level??'—').join(' | ')} | ${r.judgment.state==='pending'?'pending':link(r.judgment.state,r.judgment.path)} |`),'']}),'A dash is not zero. A receipt can be valid while the judge abstains, an answer is isolated as invalid, or an item has no admissible packet evidence. See each item’s receipt disposition in `results.json`. No cross-tier weighting, normalization or free-choice estimate. Re-run only `report` and `check` to ingest further receipts; never rebuild a submitted packet.','');
 const recipeIndex=text.indexOf('node scripts/experience/local-profiles.mjs bundle');text.splice(recipeIndex+1,0,'node scripts/experience/local-profiles.mjs seal     # new batch only; never reseal changed evidence');
 text.push('### Audit exceptions and transport','','The raw library status `unverified` includes both screenshot timeouts and intentionally deferred visual checks on external submissions; see the recorded reason for each case. Complete reports are validated independently of process exit. Retest evaluators terminated during teardown after a complete report was on disk (null exit code): '+(rows.filter(r=>r.retest&&r.retest.exitCode===null).map(r=>r.set+' '+r.id).join(', ')||'none')+'. No first-pass result was overwritten. A model receipt can also contain a rejected item response: only its validated non-null grades are included.','',`The published ${link('packet and provenance seal',rel(sealFile))} protects the inputs. \`node scripts/experience/local-profiles.mjs check --require-judges\` fails if any expected receipt is absent or invalid. \`node scripts/experience/local-profiles.mjs archive\` packages the verified reports, deposited receipts, and their cited raw evidence, without collecting the environment or secrets. Extract from the PWB root; submitted packet paths refer to the original host, while provenance also supplies repo-relative paths.`,'');
 await writeFile(join(docs,'README.md'),text.join('\n'));
 const detail=['# Item-by-task evidence ledger','','P04 item IDs and source weights are unchanged. Status, context, limits and evidence apply only to the indicated artifact. Validated external Qwen judgments are item levels out of four. **No A/C total or retention points.**',''];
 for(const r of rows){detail.push(`## ${r.set} ${r.id}`,'',`**${r.title}** (${r.dimension}, ${r.tier}); ${r.goal} — ${link('builder',r.sources.builder)}, ${link('contract',r.sources.evaluator)}, ${link('task card',r.sources.experienceCard)}. Frozen artifact: \`${r.artifactVersion}\`.`,
 '',`Library replay: ${link(short(r.firstRun)+' cases passed',r.firstRun.report)}${r.retest?' → retest '+link(short(r.retest),r.retest.report):''}. Historical references (not fresh or generated): ${link('guide layouts',guidePath)}, ${link('family archive',r.archive.family[0].path)}.${r.archive.exactGenerated?' Historical exact generated build: '+link(r.archive.exactGenerated.kind,r.archive.exactGenerated.path)+'.':''} Exact JSON pointers and hash matches in [results.json](results.json).`,'','| P04 item | Weight | Status | Task context | Observation / limit | Evidence |','|---|---:|---|---|---|---|');
 for(const i of r.items){const refs=i.citations.slice(0,3).map(p=>link(basename(p.split('#')[0])==='trace.json'?basename(dirname(p))+'/trace':basename(p.split('#')[0]),p.split('#')[0]));if(i.citations.length>3)refs.push('[more](results.json)');detail.push(`| ${i.id} | ${i.weight} | ${i.status} | ${bar(i.context)} | ${bar(i.reason)}${i.judgment?.level===null?' **No grade** ('+i.judgment.disposition+'): '+bar(i.judgment.reason):''} | ${refs.join(' · ')} |`)}detail.push('')}
 await writeFile(join(docs,'items.md'),detail.join('\n'));console.log('report',ref.length,gen.length,itemSummary)}
if(process.argv[2]==='report'){await checkSeal();await report();}

async function check(){await checkSeal();const result=await json(join(docs,'results.json')),checks={reference:0,generated:0,itemDecisions:0,frameRoles:0,PNGFiles:new Set(),trialChecks:0,replayHashes:0,judgeReceipts:0,gradedItems:0,scopedSoaks:0};
 assert.equal(result.collectorSha256,await hash(fileURLToPath(import.meta.url)),'regenerate report after source changes');assert.deepEqual(result.submittedFiles,await sealValue());
 assert.equal(ids.length,20);assert.equal(tasks.filter(t=>t.tier==='atom').length,10);assert.equal(tasks.filter(t=>t.tier==='combination').length,10);
 const repair=await json(here('baselines/high-repair-001/results.json'));
 const cache=new Map(),read=async p=>{if(!cache.has(p))cache.set(p,await json(here(p)));return cache.get(p)};
 for(const set of sets){const rows=result.rows.filter(r=>r.set===set),index=await json(indexFile(set)),expected=tasks.filter(t=>fits(set,t)).map(t=>t.id);assert.deepEqual(rows.map(r=>r.id),expected);assert.deepEqual(index.map(r=>r.id),expected);const seen=new Set();
 for(const [i,row] of rows.entries()){const t=tasks.find(t=>t.id===row.id),p=await json(packetFile(set,t.id)),sv=row.artifactVersion;
 assert.equal(sv,await artifactDigest(folder(set,t))+(set==='reference'?'/'+t.id:''));assert.equal(p.artifactVersion,sv);assert.equal(p.id,t.id);assert.equal(row.firstRun.artifactVersion,sv);
 if(set==='generated'){const version=t.id==='C12'?(await read(archiveC12)).artifactVersion:repair.records.find(r=>r.taskId===t.id).repairedArtifactVersion;assert.equal(sv,version);assert.equal((await json(join(folder(set,t),t.id+'.json'))).id,t.id)}
 assert.deepEqual(index[i],{id:t.id,notes:p.notes,frames:p.frames.map(({file,kind,phase})=>({file,kind,phase}))});assert.equal(row.frames.length,p.frames.length);assert.equal(p.frames.filter(f=>f.kind==='entry').length,1);assert(p.frames.filter(f=>f.kind==='scene').length>=2);
 for(const [n,f] of row.frames.entries()){const pf=p.frames[n];assert.equal(f.id,t.id);assert.equal(f.set,set);assert.equal(f.artifactVersion,sv);assert.equal(here(f.file),pf.file);assert.equal(f.phase,pf.phase);assert.equal(f.kind,pf.kind);const bytes=await readFile(pf.file);assert.equal(sha(bytes),f.sha256);const im=PNG.sync.read(bytes);assert.equal(im.width,f.width);assert.equal(im.height,f.height);const colors=new Set();for(let x=0;x<im.data.length;x+=64)colors.add(im.data.readUInt32BE(x));assert(colors.size>4,'blank frame: '+f.file);
 if(f.source.report){const report=await read(f.source.report);assert.equal(report.taskId,t.id);assert.equal(report.artifactVersion,sv);const src=report.evidence.find(e=>e.id===f.source.evidenceId);assert.equal(resolve(dirname(here(f.source.report)),src.storagePath),pf.file);assert.equal(src.contentDigest,f.sha256);assert(report.cases.find(c=>c.caseId===splitCase(src.id)).evidenceRefs.includes(src.id))}
 else{const src=await read(f.source.record);assert.equal(src.id,t.id);assert.equal(src.set,set);assert.equal(src.artifactVersion,sv);if(set==='reference')assert.equal(new URL(src.url).searchParams.get('task'),t.id);const target=f.source.pointer.split('/').slice(1).reduce((v,k)=>v[k],src);assert.equal(target.file,pf.file);assert.equal(target.sha256,f.sha256);if(f.kind==='motion')assert.equal(target.state.tick,pf.tick)}
 checks.frameRoles++;checks.PNGFiles.add(pf.file);seen.add(f.file);}
 const cp=await read(row.probe.path);assert.equal(await hash(here(row.probe.path)),row.probe.sha256);assert.equal(cp.trials.length,3);for(const tr of cp.trials){assert(tr.inputs.every(e=>e.trusted));assert(tr.inputs.some(e=>e.type==='keydown'));assert.equal(tr.observed,milestone(cp.key,tr.initial,tr.last,tr.events,tr.frames));assert(tr.frames.every((f,i)=>f.state.attemptId===tr.initial.attemptId&&(!i||f.ms-tr.frames[i-1].ms===48)));checks.trialChecks++}
 for(const r of [row.firstRun,row.retest].filter(Boolean)){await auditReplay(here(r.path));checks.replayHashes++}
 assert.deepEqual(row.items.map(x=>[x.id,x.weight]),rubric.items.map(x=>[x.id,x.weight]));assert(row.items.every(x=>[M,P,U,N].includes(x.status)&&x.context&&x.reason&&x.citations.length));
 for(const item of row.items){assert(item.citations.every(p=>existsSync(here(p.split('#')[0]))));if(item.id.startsWith('optional-'))assert.equal(item.status,N);if(item.status!==M)assert.equal(item.score,null);if(item.score){assert.equal(item.score.kind,'model item level');assert.equal(item.judgment.level,item.score.level);assert(item.judgment.cited.length);checks.gradedItems++} checks.itemDecisions++}
 const items=structuredClone(row.items),meta=await ingest(set,p,items);assert.equal(meta.state,row.judgment.state,'New or missing receipt: run report first');assert.notEqual(meta.state,'rejected',meta.reason);assert.deepEqual(meta,row.judgment);assert.deepEqual(items,row.items,'Published item verdicts differ from the validated receipt');if(meta.state==='validated')checks.judgeReceipts++;else if(process.argv.includes('--require-judges'))throw Error('Receipt not yet present: '+meta.path);
 for(const s of row.soaks){const trace=await json(here(s.path));assert.equal(s.sha256,await hash(here(s.path)));assert.equal(trace.realClock,true);assert.equal(trace.artifactVersion,sv);assert.equal(trace.id,t.id);assert(new URL(trace.url).searchParams.get('task')===t.id);assert(trace.inputs.length>0&&trace.inputs.every(e=>e.trusted));assert(trace.events.every(e=>e.type!=='scenario_loaded'&&e.attemptId===0));assert(trace.samples.every((q,i)=>q.state.attemptId===0&&(!i||q.wallMs>=trace.samples[i-1].wallMs&&q.state.tick>=trace.samples[i-1].state.tick)));
 const openEvents=trace.events.filter(e=>e.type==='gate_changed'&&e.data.open);for(const c of trace.cycles){assert(openEvents.some(e=>e.tick<=c.openTick&&e.tick>c.openTick-12));assert(c.crossTick>c.openTick&&c.backTick>c.crossTick);const cross=trace.samples.find(q=>q.label==='crossed'&&q.state.tick===c.crossTick);assert(cross?.state.gate.open&&cross.state.avatar.position[0]>cross.state.gate.position[0]);if(c.kind==='expiry-block-reopen-cross'){const seq=trace.samples.filter(q=>q.state.tick>=c.openTick&&q.state.tick<=c.crossTick);assert(seq.some(q=>q.label==='continued pressure'&&!q.state.gate.open&&q.state.avatar.position[0]<q.state.gate.position[0]));assert(seq.some(q=>q.label==='reopen after physical block'&&q.state.gate.open))}}checks.scopedSoaks++}
 checks[set]++;
 }
 }
 const stats={...checks,PNGFiles:checks.PNGFiles.size,reportSha256:await hash(join(docs,'results.json')),submittedSealSha256:await hash(sealFile),checkedAt:new Date().toISOString()};assert.equal(stats.itemDecisions,253);await save(join(docs,'self-check.json'),stats);console.log('PASS',stats)}
if(process.argv[2]==='check')await check();
async function archive(){await checkSeal();const result=await json(join(docs,'results.json')),ck=await json(join(docs,'self-check.json'));assert.equal(ck.reportSha256,await hash(join(docs,'results.json')));assert.equal(result.collectorSha256,await hash(fileURLToPath(import.meta.url)));
 const files=new Set([rel(fileURLToPath(import.meta.url)),guidePath,rubricPath,rel(sealFile),...Object.keys(result.submittedFiles),...['README.md','items.md','results.json','self-check.json'].map(f=>rel(join(docs,f)))]);
 for(const row of result.rows){for(const v of Object.values(row.sources))files.add(v);for(const v of row.archive.family)files.add(v.path);if(row.archive.exactGenerated)for(const k of ['path','generation','separateVisualReview']){const v=row.archive.exactGenerated[k];if(v)files.add(v)}if(row.judgment.state==='validated')files.add(row.judgment.path);
 files.add(row.probe.path);for(const s of row.soaks)files.add(s.path);for(const f of row.frames){files.add(f.file);if(f.source.record)files.add(f.source.record);if(f.source.report)files.add(f.source.report)}
 for(const r of [row.firstRun,row.retest].filter(Boolean)){files.add(r.path);files.add(r.report);files.add((await json(here(r.path))).log);for(const e of (await json(here(r.report))).evidence)files.add(rel(resolve(dirname(here(r.report)),e.storagePath)))}
 }
 const paths=[...files].sort();assert(paths.every(p=>!p.startsWith('/')&&!p.includes('..')&&!p.includes('\n')));const list=join(out,'archive-members.txt');await writeFile(list,paths.join('\n')+'\n');const path=join(out,'review-evidence.tar.gz');
 const proc=spawn('tar',['-czf',path+'.tmp','-T',list],{cwd:root,env:{...env,COPYFILE_DISABLE:'1'},stdio:'inherit'});const code=await new Promise((r,j)=>{proc.once('error',j);proc.once('close',r)});assert.equal(code,0);await rename(path+'.tmp',path);await save(join(out,'archive-receipt.json'),{file:rel(path),sha256:await hash(path),members:paths.length,reportSha256:ck.reportSha256});console.log('archive',paths.length,rel(path));}
if(process.argv[2]==='archive')await archive();
if(!['replay','retest','capture','compare','soak','bundle','seal','report','check','archive'].includes(process.argv[2]))throw Error('Use replay | retest | capture | compare | soak | bundle | seal | report | check [--require-judges] | archive');
