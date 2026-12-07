// P05 native-browser experience adapter. From the PWB root:
// node scripts/experience/keys.mjs prepare | exercise
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, readFile, readdir, rename, writeFile} from 'node:fs/promises';
import {basename, dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {existsSync} from 'node:fs';
import {chromium} from 'playwright-core';
import {performance} from 'node:perf_hooks';
import {PerspectiveCamera,Vector3} from 'three';
import {PNG} from 'pngjs';
import {serveReference} from '../server.mjs';
import {artifactDigest} from '../browser-evaluation.mjs';

const here = fileURLToPath(import.meta.url);
const root = resolve(dirname(here), '../..');
const home = join(root, 'runs/pwb-exp-dec06/keys');
const archive = join(root, 'baselines/p05/codex-001');
const archivedGate = join(archive, 'evidence/report.json');
const frozen = '662d510e5c4eb98edad5ff770bdd41969aea9cf08f753b9de6864cc54f338a18';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = async file => JSON.parse(await readFile(file, 'utf8'));
const output = out => out ? (basename(resolve(out)) === 'pwb-exp-dec06' ? join(resolve(out),'keys') : resolve(out)) : home;

async function verified(id, gameDir, gatePath) {
  assert.equal(id, 'P05');
  const gate = await json(gatePath);
  assert.equal(hash(await readFile(gatePath)), '0e8a7b54361275b2bc680cbdaa5ccf7d641ebdfa399b885b0bacce89d254ee01','unexpected functional report bytes');
  assert.equal(gate.taskId, id);
  assert.equal(gate.artifactVersion, frozen);
  assert.equal(await artifactDigest(gameDir), frozen, 'stage and archived functional gate differ');
  assert.equal(gate.summary.strictTaskSuccess, true);
  assert.deepEqual(gate.summary.journeys, {passed:2,planned:2});
  for (const name of ['launch','probe','pickup_unique','reject_wrong_color','unlock_correct_and_cross','reject_bypass','finish_upper','finish_lower'])
    assert.equal(gate.cases.find(c=>c.caseId===name)?.status, 'pass', name);
}

export async function prepare(id, out) {
  assert.equal(id, 'P05');
  const gameDir = join(output(out), 'game');
  const generation = await json(join(archive, 'generation.json'));
  const manifest = {...generation.inputDigests, ...generation.generatedFiles};
  await mkdir(gameDir, {recursive:true});
  for (const [name, digest] of Object.entries(manifest)) {
    const src = Object.hasOwn(generation.generatedFiles, name) ? join(archive, 'game', name) :
      name.endsWith('.json') ? join(root, 'pilot/builder', name) :
      join(root,'node_modules/three', name==='LICENSE' ? '' : 'build', name);
    let bytes = await readFile(src);
    if (name==='P05.json' && hash(bytes)!==digest) bytes = Buffer.from(bytes.toString('utf8').replace(/\r?\n/g,'\r\n'));
    assert.equal(hash(bytes), digest, `archive source: ${name}`);
    const dst = join(gameDir,name);
    try { assert.equal(hash(await readFile(dst)), digest, `unexpected existing stage file: ${dst}`); }
    catch(e) { if(e.code!=='ENOENT') throw e; await writeFile(dst,bytes,{flag:'wx'}).catch(async err=>{
      if(err.code!=='EEXIST') throw err; assert.equal(hash(await readFile(dst)), digest);
    }); }
  }
  assert.deepEqual((await readdir(gameDir)).sort(), Object.keys(manifest).sort());
  await verified(id, gameDir, archivedGate);
  return {gameDir, urlPath:'/', gatePath:archivedGate, playGoal:'Reach the exit.',
    controls:'W/A/S/D move; touch a key to pick it up; E unlocks a nearby matching lock; R restarts.',
    actorPosition:'avatar.position', interactKeys:['e'], restartKey:'r'};
}

if (process.argv[1] && resolve(process.argv[1])===here && process.argv[2]==='prepare')
  console.log(JSON.stringify(await prepare('P05',process.argv[3]),null,2));

const save = async (file,data)=>{
  const tmp=file+'.tmp-'+process.pid;
  await writeFile(tmp,JSON.stringify(data,null,2)+'\n'); await rename(tmp,file);
};
async function launch(){
  const executablePath=[process.env.CHROME_PATH,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium',chromium.executablePath()].find(p=>p && existsSync(p));
  assert.ok(executablePath,'set CHROME_PATH to an installed Chromium browser');
  return chromium.launch({executablePath,headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows',
    ...(process.platform==='darwin'?['--use-angle=metal','--enable-gpu']:['--use-angle=swiftshader','--enable-unsafe-swiftshader'])]});
}
const readState = page=>page.evaluate(()=>({ ...window.__gameTest.getSnapshot(),
  now:performance.now(), timeOrigin:performance.timeOrigin, prompt:document.querySelector('#prompt').textContent,
  result:document.querySelector('#finish').hidden?null:document.querySelector('#result').textContent }));
const readEvents = (page,seq)=>page.evaluate(s=>window.__gameTest.getEvents(s),seq);
async function enter(page, url){
  await page.goto(url,{waitUntil:'load'});
  await page.waitForFunction(()=>window.__gameTest?.getSnapshot().tick>0,null,{timeout:30000});
}
// Observe published snapshots/HUD and send real Playwright key events. No setters,
// forced scenarios, virtual clock, injected game inputs, or scripted scene changes.
async function journey(page,{branch,miss=false,wrongColor=false,seq=0,stage=async()=>{},caseId,transition=async(_name,act)=>act()}){
  const stages=[],inputs=[]; const color=branch==='lower'?'blue':'amber', other=color==='blue'?'amber':'blue';
  const entry=await readState(page), attempt=entry.attemptId;
  assert.deepEqual(entry.avatar.position,[0,0,8]); assert.equal(entry.outcome,'none'); assert.equal(entry.traversedBranch,null);
  assert.deepEqual(entry.inventory,{blue:0,amber:0});
  for(const c of [color,other]) assert.equal(entry.keys[c].collected,false);
  for(const d of ['upper','lower']) assert.deepEqual(entry.doors[d],{locked:true,passable:false});
  const mark=async name=>{const s=await readState(page); assert.equal(s.attemptId,attempt); stages.push({name,...s}); await stage(name,s); return s;};
  const wait=async (fn,arg)=>{const h=await page.waitForFunction(fn,arg,{timeout:9000,polling:'raf'});await h.dispose();};
  const axis=async (k,index,dest)=>{
    const sign=['s','d'].includes(k)?1:-1;
    const from=(await readState(page)).avatar.position;
    if(sign*(from[index]-dest)>=0)return;
    inputs.push({key:k,aim:[index,dest],from,downMs:performance.now()}); const input=inputs.at(-1);
    await page.keyboard.down(k); try{await wait(([i,t,d])=>d*(window.__gameTest.getSnapshot().avatar.position[i]-t)>=0,[index,dest,sign]);}
    finally{await page.keyboard.up(k);input.upMs=performance.now();input.to=(await readState(page)).avatar.position;}
  };
  const goZ=async z=>axis((await readState(page)).avatar.position[2]>z?'w':'s',2,z);
  const goX=async x=>{for(let pass=0;pass<6;pass++){const actual=(await readState(page)).avatar.position[0];if(Math.abs(actual-x)<.2)return;
    await axis(actual>x?'a':'d',0,x);}assert.ok(Math.abs((await readState(page)).avatar.position[0]-x)<.35,'lateral aiming did not settle');};
  const use=async()=>{const t=(await readState(page)).tick; inputs.push({key:'e',downMs:performance.now()}); await page.keyboard.press('e');
    await wait(n=>window.__gameTest.getSnapshot().tick>=n+2,t);};
  await mark('entry');
  if(wrongColor){assert.ok(miss && branch==='upper'); await goX(-.9); await goZ(.85);
    assert.equal((await mark('blue-on-lower')).inventory.blue,1); await goZ(6.8); await mark('return-to-entrance');}
  if(branch==='upper'){
    await goX(4); await goZ(2); await mark('ascent'); await goZ(-1.64);
    await goX(miss?-.9:1.08); await mark('upper-deck');
  }else{await goX(miss?1.02:-.92); await goZ(3); await mark('lower-deck');}
  const siteZ=branch==='lower'?1:-4;
  if(miss){
    await goZ(-6.61); await use(); const hold=await mark('lock-rejected');
    assert.equal(hold.inventory[color],0); assert.equal(hold.keys[color].collected,false); assert.equal(hold.doors[branch].locked,true);
    assert.equal(hold.prompt,`Requires the ${color} key`); assert.equal(hold.traversedBranch,null);
    // A second forward hold tests collision persistence; a failed E alone is not a crossing test.
    await page.keyboard.down('w'); inputs.push({key:'w',downMs:performance.now(),hold:'collision probe'});
    try{await wait(t=>window.__gameTest.getSnapshot().tick>=t+18,hold.tick);}finally{await page.keyboard.up('w');inputs.at(-1).upMs=performance.now();}
    const blocked=await mark('blocked-forward'); assert.ok(blocked.avatar.position[2]>-7);
    assert.equal(blocked.outcome,'none'); assert.equal(blocked.traversedBranch,null);
    assert.equal(blocked.doors[branch].passable,false); assert.deepEqual(blocked.inventory,{blue:wrongColor?1:0,amber:0});
    const pre=(await readEvents(page,seq)).filter(e=>e.attemptId===attempt && ['door_state_changed','inventory_changed','outcome_changed'].includes(e.type));
    assert.deepEqual(pre.map(e=>e.data),wrongColor?[{color:'blue',before:0,after:1,action:'pickup',objectId:'blue'}]:[]);
    await goX(branch==='lower'?-.9:1.03); await goZ(siteZ-1.35);
  }else{await goZ(siteZ+1.4);}
  await mark('key-near');
  await transition('pickup',()=>goZ(siteZ+(miss?.75:-.78)));
  const pickup=await mark('key-collected'); assert.equal(pickup.inventory[color],1); assert.equal(pickup.keys[color].collected,true);
  await goZ(-6.17); const locked=await mark('matching-lock'); assert.equal(locked.doors[branch].locked,true);
  await transition('unlock',()=>use()); const unlocked=await mark('lock-open'); assert.equal(unlocked.doors[branch].passable,true); assert.equal(unlocked.inventory[color],0);
  await transition('crossing',()=>goZ(-8.5)); const crossed=await mark('past-gate'); assert.equal(crossed.traversedBranch,branch); assert.equal(crossed.outcome,'none');
  await goZ(-15.55); const approach=await mark('exit-approach'); assert.equal(approach.avatar.supportSurface,'exit'); assert.equal(approach.outcome,'none');
  await transition('arrival',()=>goZ(-17)); const end=await mark('victory'); assert.equal(end.outcome,'victory');
  assert.equal(end.keys[other].collected,wrongColor); assert.equal(end.inventory[other],wrongColor?1:0);
  assert.equal(end.doors[branch==='upper'?'lower':'upper'].locked,true);
  assert.ok(end.result?.includes(branch));
  const events=(await readEvents(page,seq)).filter(e=>e.attemptId===attempt);
  const sig=events.filter(e=>['inventory_changed','door_state_changed','outcome_changed'].includes(e.type));
  if(wrongColor){const e=sig.shift();assert.equal(e.type,'inventory_changed');assert.deepEqual(e.data,{color:'blue',before:0,after:1,action:'pickup',objectId:'blue'});}
  assert.deepEqual(sig.map(e=>e.type),['inventory_changed','inventory_changed','door_state_changed','outcome_changed']);
  assert.deepEqual(sig.map(e=>e.data),[{color,before:0,after:1,action:'pickup',objectId:color},
    {color,before:1,after:0,action:'unlock',objectId:branch},{doorId:branch,locked:false,passable:true},{outcome:'victory'}]);
  assert.ok(events.some(e=>e.type==='contact_changed'&&e.data.objectId==='goal'&&e.data.touching));
  return {caseId,branch,miss,wrongColor,attempt,stages,inputs,events,lastSeq:events.at(-1).sequence};
}

async function soakRun(id,cfg,out){
  await verified(id,cfg.gameDir,cfg.gatePath);
  const dest=join(out,'soak'); await mkdir(dest,{recursive:true});
  const server=await serveReference(0,cfg.gameDir); let browser,page,begin,seq=0,origin;
  const attempts=[],recoveries=[],errors=[]; let elapsedMs=0,pages=0,navigations=0,normal=0,i=0,loaded,firstVictory,restarts=0;
  const detail=()=>({id,artifactVersion:frozen,targetMs:600000,elapsedMs,browserPages:pages,clock:'real',normal,recoveries,
    status:'unknown',browser:browser?.version(),normalDefinition:'Completed direct (no-miss) matching-key journeys; independent of branch.',
    recoveryDefinition:'One elapsed ms duration per completed same-attempt correction (rejected E to victory); diagnostic units, not independent model decisions.',
    attempts,firstVictory,restarts,navigations,timeOrigin:origin,errors});
  try{
    browser=await launch(); const ctx=await browser.newContext({viewport:{width:640,height:420},deviceScaleFactor:1});
    ctx.on('page',()=>{pages++;}); page=await ctx.newPage();
    page.on('pageerror',e=>errors.push(String(e))); page.on('crash',()=>errors.push('renderer crashed'));
    page.on('framenavigated',f=>{if(f===page.mainFrame())navigations++;});
    await enter(page,new URL(cfg.urlPath,server.url).href);
    loaded=await readState(page); origin=loaded.timeOrigin; begin=performance.now();
    await save(join(dest,'progress.json'),{...detail(),startedAt:new Date().toISOString()});
    while(performance.now()-begin<600000){
      const branch=i%2?'upper':'lower',miss=i%4>=2;
      if(i){const prev=await readState(page);assert.equal(prev.outcome,'victory'); await page.keyboard.press('r');
        const next=await readState(page);assert.equal(next.attemptId,prev.attemptId+1); assert.equal(next.timeOrigin,origin);restarts++;}
      const run=await journey(page,{branch,miss,seq,caseId:`cycle-${String(i+1).padStart(3,'0')}`});
      const end=run.stages.at(-1),rEvents=run.events.filter(e=>e.type==='attempt_restarted');
      assert.equal(rEvents.length,i?1:0); if(i) assert.equal(rEvents[0].data.reason,'retry');
      assert.equal(end.timeOrigin,origin); const t=Math.round(end.now-loaded.now);
      if(!i)firstVictory={afterMs:t,attemptId:run.attempt,tick:end.tick,branch,precedingRestarts:0};
      const blocked=run.stages.find(s=>s.name==='lock-rejected');
      seq=run.lastSeq; const record=join(dest,run.caseId+'.json'); await save(record,run);
      if(blocked)recoveries.push(Math.round(end.now-blocked.now)); else normal++;
      attempts.push({attempt:run.attempt,branch,miss,fromMs:Math.round(run.stages[0].now-loaded.now),toMs:t,exitTick:end.tick,record});
      i++;elapsedMs=Math.round(performance.now()-begin); await save(join(dest,'progress.json'),detail());
      console.log(`P05 soak: ${i} ${branch} ${miss?'recovered':'direct'} at ${elapsedMs} ms`);
    }
    const tail=await readState(page);
    assert.ok(tail.now-loaded.now>=600000 && elapsedMs>=600000 && pages===1 && navigations===1);
    assert.ok(!errors.length && attempts.length>=4 && recoveries.length>=2 && normal>=2);
    const result={...detail(),browserElapsedMs:Math.round(tail.now-loaded.now),status:'completed',
      detail:'One page, one navigation, normal entry; repeats lower direct / upper direct / lower missed pickup then backtrack / upper missed pickup then backtrack. Every attempt ends after matching pickup, one legal E, actual crossing and victory. Only R between completed runs. Elapsed may include completing the last journey after 600 s.'};
    await save(join(dest,'result.json'),result);return result;
  }catch(e){if(begin)elapsedMs=Math.round(performance.now()-begin);errors.push(String(e));
    const result={...detail(),partialState:page?await readState(page).catch(()=>null):null,detail:String(e)};
    await save(join(dest,'result.json'),result);throw e;
  }finally{await browser?.close();await server.close();}
}

if(process.argv[1] && resolve(process.argv[1])===here && process.argv[2]==='soak'){
  const dir=output(process.argv[3]); await soakRun('P05',await prepare('P05',dir),dir);
}

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const viewport={width:960,height:600};
// Predicted screen boxes only for settled-camera observations, using the frozen
// artifact's camera geometry. Source screenshots remain untouched, full and native.
function projected(s,p){
  const [x,y,z]=s.avatar.position, c=new PerspectiveCamera(45,viewport.width/viewport.height,.1,130);
  c.position.set(x+1.1,y+6.2,z+8.1);c.lookAt(x,y+.1,z-2.4);c.updateMatrixWorld();
  const v=new Vector3(...p).project(c); return [(v.x+1)*viewport.width/2,(1-v.y)*viewport.height/2];
}
function regions(series,branch,s){
  const staticPanel=[29,27,43,43],worldLane=[300,185,365,275], inventoryDigits=[888,52,26,56],routeLabel=[130,121,69,57];
  if(series==='idle-key'){
    const isUpper=branch==='upper'; const [x,y]=projected(s,[isUpper?1:-1,(isUpper?3:0)+.76,isUpper?-4:1]).map(Math.round);
    return {key:[x-22,y-24,44,48],adjacentFloor:[x+42,y-24,44,48],staticPanel};
  }
  if(series==='unlock'){
    const p=projected(s,[0,(branch==='upper'?3:0)+1.1,-7]).map(Math.round);
    return {lockCenter:[p[0]-80,p[1]-32,160,64],inventoryDigits,routeLabel,staticPanel};
  }
  return {worldLane,inventoryDigits,staticPanel};
}
function differ(a,b,rect){
  const [x,y,w,h]=rect; assert.ok(x>=0&&y>=0&&x+w<=a.width&&y+h<=a.height);
  let changed=0,sum=0;
  for(let row=y;row<y+h;row++)for(let col=x;col<x+w;col++){
    const k=(row*a.width+col)*4,dr=Math.abs(a.data[k]-b.data[k]),dg=Math.abs(a.data[k+1]-b.data[k+1]),db=Math.abs(a.data[k+2]-b.data[k+2]);
    if(Math.max(dr,dg,db)>=12)changed++;sum+=dr+dg+db;
  }
  return {changedPixels:changed,area:w*h,changedFraction:+(changed/(w*h)).toFixed(5),meanAbsChannelDelta:+(sum/(3*w*h)).toFixed(3)};
}
async function paired(id,cfg,out){
  const dir=join(out,'paired',new Date().toISOString().replace(/[:.]/g,'-'));
  await mkdir(dir,{recursive:true}); const frames=[],cases=[],motion=[],errors=[];
  const server=await serveReference(0,cfg.gameDir);let browser;
  const specs=[{caseId:'finish_lower',branch:'lower'},{caseId:'finish_upper',branch:'upper'},
    {caseId:'lower_miss_recover',branch:'lower',miss:true},{caseId:'upper_wrong_color_recover',branch:'upper',miss:true,wrongColor:true}];
  const criteria={entry:'Independent fresh normal page for each case; empty inventory, both locks closed, attempt 0, no R or local scenario.',
    route:'Matching color 0→1 pickup, 1→0 spend, same-floor lock changes once, observed traversedBranch and position beyond z=-7 on that floor before any win, exit surface then goal contact and exactly one victory. Other lock stays closed.',
    rejection:'E at closed gate with no matching key; HUD requires matching color, ≥18 active ticks of forward input stay on near side, no gate/inventory/outcome changes due to that attempt. Recover in same attempt (not by restart).',
    wrongColor:'After a legal blue pickup on the lower floor, return to entrance, take the ramp and miss amber. At upper lock blue=1, amber=0. Blue remains 1 throughout rejection, amber pickup, upper unlock and victory.',
    comparison:'Compare positive-z backtracking meters and unsuccessful E count within the same lower route. This programmed contrast isolates approach geometry; wall times/exit ticks in screenshot journeys include recording pauses. No participant or model improvement claim.',
    motion:'Actual time-ordered full viewport PNGs bracketed by public snapshot reads. Each route: settled-key idle series needs ≥4 samples, unchanged actor, temporal color changes within key box vs unmoving nearby control; pickup, gate state switch, traversing, arrival get separate series. Movement evidence needs time and position change, not just changed pixels.',
    soak:'Single page/timeOrigin/navigation, both browser and host real elapsed ≥600000 ms; lower and upper direct plus a missed-key rejection/recovery on each floor. Report actual counts plus capped ten-run coverage. No virtual clock or reload.'};
  await save(join(dir,'criteria.json'),criteria);
  try{browser=await launch();
    for(const spec of specs){
      const {caseId,branch,miss}=spec; const folder=join(dir,caseId);await mkdir(folder);
      const ctx=await browser.newContext({viewport,deviceScaleFactor:1}); const page=await ctx.newPage();
      page.on('pageerror',e=>errors.push(String(e)));page.on('crash',()=>errors.push('renderer crashed'));
      let shotN=0; const clockedFrames=[],groups=[];
      const take=async(phase,kind,series)=>{
        const file=join(folder,`${String(++shotN).padStart(3,'0')}-${phase}.png`);
        const before=await readState(page); const bytes=await page.screenshot({path:file,type:'png',timeout:12000});const after=await readState(page);
        assert.equal(before.attemptId,0);assert.equal(after.attemptId,0);
        const descriptor={file,phase,tick:after.tick,caseId,...(series?{series:caseId+'-'+series}:{}),kind};
        frames.push(descriptor);const sample={...descriptor,before,after,sha256:hash(bytes)};clockedFrames.push(sample);
        return sample;
      };
      const settle=async()=>{const s=await readState(page);await page.waitForFunction(t=>window.__gameTest.getSnapshot().tick>=t+63,s.tick,{timeout:6000});};
      const group=async(name,action)=>{
        const samples=[];const sample=async()=>samples.push(await take(`${name}-${String(samples.length).padStart(2,'0')}`,'motion',name));
        await sample();
        if(action){let finished=false;const moving=action().finally(()=>{finished=true;});
          // Attach rejection immediately and always release/await any in-flight input.
          moving.catch(()=>{});try{do{await sample();await sleep(40);}while(!finished);}finally{await moving;}
        }else for(let i=0;i<5;i++){await sleep(70);await sample();}
        await sample();groups.push({name,samples});
      };
      try{
        await enter(page,new URL(cfg.urlPath,server.url).href);
        const run=await journey(page,{...spec,stage:async(name)=>{
          if(name==='key-near'&&!miss){await settle();await group('idle-key');}
          if(name==='matching-lock'&&!miss)await settle();
          const kind=name==='entry'?'entry':name==='lock-rejected'||name==='blocked-forward'||(miss&&name==='key-collected')?'contrast':'scene';
          await take(name,kind);
        },transition:(name,act)=>miss?act():group(name,act)});
        assert.equal(run.attempt,0);assert.ok(!run.events.some(e=>e.type==='attempt_restarted'));assert.equal(run.stages[0].timeOrigin,run.stages.at(-1).timeOrigin);
        const cross=run.stages.find(s=>s.name==='past-gate');assert.equal(cross.avatar.supportSurface,branch);assert.ok(cross.avatar.position[2]<-7);
        const legs=run.inputs.filter(input=>input.aim);
        const metric={pathXZMetres:+legs.reduce((sum,{from,to})=>sum+Math.hypot(from[0]-to[0],from[2]-to[2]),0).toFixed(3),
          positiveZBacktrackMetres:+legs.reduce((sum,{from,to})=>sum+Math.max(0,to[2]-from[2]),0).toFixed(3),
          unlockPresses:run.inputs.filter(k=>k.key==='e').length,rejectedE:run.stages.filter(s=>s.name==='lock-rejected').length,
          exitTick:run.stages.at(-1).tick,attemptId:run.attempt,firstWin:true,restarts:0};
        const record=join(folder,'trace.json');await save(record,{...run,metric,frames:clockedFrames}); cases.push({...spec,metric,record});
        for(const {name,samples} of groups){
          const rects=regions(name,branch,samples[0].after),stats=[];let prev;
          for(const f of samples){const curr=PNG.sync.read(await readFile(f.file));
            if(prev)stats.push(Object.fromEntries(Object.entries(rects).map(([n,rect])=>[n,differ(prev,curr,rect)])));prev=curr;
          }
          const t=samples.map(f=>({file:f.file,startMs:f.before.now,endMs:f.after.now,startTick:f.before.tick,endTick:f.after.tick,
            positionBefore:f.before.avatar.position,positionAfter:f.after.avatar.position,open:f.after.doors[branch].passable,inventory:f.after.inventory,outcome:f.after.outcome}));
          motion.push({caseId,series:name,rects,frames:t,adjacentPairDifferences:stats,
            maxChangedFractions:Object.fromEntries(Object.keys(rects).map(n=>[n,Math.max(...stats.map(d=>d[n].changedFraction))]))});
        }
        console.log(`P05 paired ${caseId}: ${shotN} frames, ${metric.pathXZMetres} m, ${metric.rejectedE} rejected E`);
      }finally{await ctx.close();}
    }
    assert.ok(!errors.length);const direct=cases[0].metric,miss=cases[2].metric;
    assert.ok(miss.positiveZBacktrackMetres>direct.positiveZBacktrackMetres+6 && miss.rejectedE===1 && direct.rejectedE===0);
    const motionPath=join(dir,'regional-motion.json');await save(motionPath,{viewport,units:'CSS pixels, top-left origin; raw PNG RGB, ≥12 difference in any channel; times in monotonic ms from navigation, ticks from the game. An image instant is bracketed, not exactly synchronized with either snapshot.',series:motion});
    const result={id,artifactVersion:frozen,gatePath:cfg.gatePath,gameDir:cfg.gameDir,urlPath:cfg.urlPath,dir,frames,cases,motionPath,
      notes:[`Four independent normal entries and first victories, no restarts in paired trials. Full paths, input bounds, snapshots, HUD text and emitted events: ${dir}.`,
        `Same-route controlled contrast: lower direct ${direct.pathXZMetres} m total, ${direct.positiveZBacktrackMetres} m backtrack, ${direct.rejectedE} rejected E; lower miss-and-recover ${miss.pathXZMetres} m total, ${miss.positiveZBacktrackMetres} m backtrack, ${miss.rejectedE} rejected E. These are horizontal distances, not elapsed-time improvements.`,
        'Lower vs upper establishes two available routes, not strategic improvement or voluntary replay. The extra upper wrong-color trial legally collects blue first; rejection emits no bespoke event. E input + visible requires-amber text + blocked movement + unchanged blue inventory and gate precede a legal amber pickup, spend and win.',
        `Temporal evidence: ${motionPath}. Actor position, event and screenshot brackets distinguish pickup, open state, crossing and first victory. Door change is a discrete disappearance; not evidence of smooth opening animation. Camera travel, HUD changes and the victory overlay can all cause image deltas.`,
        'No model, human preference, assisted cue-ablation, free continuation, or learning result was measured by this scripted adapter. R between soak victories is required by the protocol, not voluntary continuation.']};
    await save(join(dir,'result.json'),result);return result;
  }finally{await browser?.close();await server.close();}
}

const unknownSoak=detail=>({elapsedMs:0,browserPages:0,clock:'real',normal:0,recoveries:[0,0],status:'unknown',detail});
async function summarizeSoak(raw){
  const actual={lower:{direct:0,miss:0},upper:{direct:0,miss:0}}; const durations={lower:[],upper:[]};
  let endSeq=0;
  for(const [i,attempt] of raw.attempts.entries()){
    const run=await json(attempt.record); assert.equal(run.attempt,i);assert.equal(run.branch,i%2?'upper':'lower');assert.equal(run.miss,i%4>=2);
    const b=run.branch,first=run.stages[0],last=run.stages.at(-1);assert.equal(first.timeOrigin,raw.timeOrigin);assert.equal(last.timeOrigin,raw.timeOrigin);
    assert.equal(first.outcome,'none');assert.equal(last.outcome,'victory');assert.equal(last.traversedBranch,b);
    assert.ok(run.events[0].sequence>endSeq);endSeq=run.events.at(-1).sequence;
    assert.equal(run.events.filter(e=>e.type==='attempt_restarted').length,i===0?0:1);
    assert.equal(run.events.filter(e=>e.type==='outcome_changed'&&e.data.outcome==='victory').length,1);
    assert.ok(run.stages.find(s=>s.name==='past-gate'&&s.traversedBranch===b&&s.avatar.position[2]<-7&&s.outcome==='none'));
    if(run.miss){const a=run.stages.find(s=>s.name==='lock-rejected'),z=run.stages.find(s=>s.name==='blocked-forward');
      assert.ok(a&&z&&z.tick-a.tick>=18&&z.doors[b].locked&&z.traversedBranch===null&&z.avatar.position[2]>-7);
      durations[b].push(Math.round(last.now-a.now));}
    actual[b][run.miss?'miss':'direct']++;
  }
  const direct=actual.lower.direct+actual.upper.direct;
  const counts=[actual.lower.miss,actual.upper.miss];
  const completed=raw.status==='completed'&&raw.elapsedMs>=600000&&raw.browserElapsedMs>=600000&&raw.browserPages===1&&raw.navigations===1&&raw.errors.length===0&&raw.restarts===raw.attempts.length-1&&Math.min(direct,...counts)>=10;
  const detail=`${raw.attempts.length} completed attempts; direct lower/upper ${actual.lower.direct}/${actual.upper.direct}, recovered lower/upper ${counts.join('/')}; normal and recoveries are verified counts capped at 10 (lower, upper). Each recovery is a deliberate missed key on its floor, not two different failure mechanics. ${raw.restarts} explicit post-victory R restarts. ${raw.detail??''}`;
  return {summary:{elapsedMs:raw.elapsedMs,browserPages:raw.browserPages,clock:'real',normal:Math.min(10,direct),recoveries:counts.map(n=>Math.min(10,n)),status:completed?'completed':'unknown',detail},actual,wrongLockRecoveryMs:durations};
}
async function joinSoak(dir,progress){
  const file=join(dir,'soak/result.json'),start=performance.now();
  while(performance.now()-start<680000){
    const r=await json(file).catch(e=>{if(e.code!=='ENOENT')throw e;return null;});
    if(r && r.timeOrigin===progress.timeOrigin){assert.equal(r.artifactVersion,frozen);assert.equal(r.id,'P05');return r;}
    await sleep(1500);
  }throw new Error('Timed out waiting for the separately started same-page soak; no completion inferred.');
}

export async function exercise(id,cfg,out,{joinStartedSoak=false}={}){
  const dir=output(out);cfg??=await prepare(id,dir);await verified(id,cfg.gameDir,cfg.gatePath);assert.equal(cfg.urlPath,'/');
  // CLI --join-soak explicitly joins the soak that was started early; bind the
  // receipt to the original document via its timeOrigin. Default runs both live.
  const early=joinStartedSoak?await json(join(dir,'soak/progress.json')):null;
  if(early){assert.equal(early.artifactVersion,frozen);assert.equal(early.id,id);assert.ok(early.timeOrigin);}
  const runSoak=(early?joinSoak(dir,early):soakRun(id,cfg,dir)).then(raw=>({raw})).catch(error=>({error:String(error)}));
  const base={id,artifactVersion:frozen,gatePath:cfg.gatePath,gameDir:cfg.gameDir,urlPath:'/',frames:[],notes:[],soak:unknownSoak('Awaiting measured same-page run.')};
  await save(join(dir,'evidence.json'),base);
  let p;try{p=await paired(id,cfg,dir);base.frames=p.frames;base.notes=p.notes;await save(join(dir,'evidence.json'),base);
    const clip=await virtualClip(id,cfg,dir);attachClip(base,clip);await save(join(dir,'evidence.json'),base);}
  catch(e){base.notes.push('Paired trial incomplete: '+String(e));await save(join(dir,'evidence.json'),base);console.error(e);}
  const {raw,error}=await runSoak;
  if(raw){const {summary,actual,wrongLockRecoveryMs}=await summarizeSoak(raw);base.soak=summary;
    await save(join(dir,'soak-summary.json'),{id,artifactVersion:frozen,source:join(dir,'soak/result.json'),...summary,actual,
      rejectedLockToVictoryMs:wrongLockRecoveryMs,firstVictory:raw.firstVictory,restarts:raw.restarts});}
  else base.soak=unknownSoak(error);
  await verified(id,cfg.gameDir,cfg.gatePath);await save(join(dir,'evidence.json'),base);
  if(!p)throw new Error('Paired evidence incomplete; see evidence.json.');return base;
}
if(process.argv[1] && resolve(process.argv[1])===here && process.argv[2]==='exercise'){
  const args=process.argv.slice(3), dir=output(args.find(s=>s!=='--join-soak'));
  const result=await exercise('P05',await prepare('P05',dir),dir,{joinStartedSoak:args.includes('--join-soak')});
  console.log(JSON.stringify({path:join(dir,'evidence.json'),frames:result.frames.length,soak:result.soak}));
  if(result.soak.status!=='completed')process.exitCode=1;
}

// Full-page screenshots include HUD but may span several ticks under load. This
// second optical measurement copies the *actual rendered WebGL surface* during
// native rAF without changing the scene, game clock, framebuffer or input.
// Each PNG is a single tick-labelled canvas frame (HTML HUD is not on canvas).
async function dense(id,cfg,out){
  await verified(id,cfg.gameDir,cfg.gatePath);const dir=join(out,'dense',new Date().toISOString().replace(/[:.]/g,'-'));
  await mkdir(dir,{recursive:true});const frames=[],series=[],cases=[];const server=await serveReference(0,cfg.gameDir);let browser;
  try{browser=await launch();for(const branch of ['lower','upper']){
    const ctx=await browser.newContext({viewport:{width:800,height:500},deviceScaleFactor:1});const page=await ctx.newPage();
    const caseId=`dense_${branch}`;try{await enter(page,new URL('/',server.url).href);
      const run=await journey(page,{branch,caseId,transition:async(name,act)=>{
        if(!['pickup','crossing'].includes(name))return act();
        const capture=page.evaluate(({branch,name})=>new Promise((resolve,reject)=>{
          const src=document.querySelector('#game canvas'),dst=document.createElement('canvas');dst.width=src.width;dst.height=src.height;
          const g=dst.getContext('2d'),rows=[];let first,doneTick,last=-100;
          const raf=now=>{try{first??=now;const s=window.__gameTest.getSnapshot();
            if(s.tick>=last+2){last=s.tick;g.drawImage(src,0,0);
              const encoded=new Promise((ok,bad)=>dst.toBlob(blob=>{if(!blob)return bad(Error('Missing canvas pixels'));
                const r=new FileReader();r.onload=()=>ok(r.result.split(',')[1]);r.onerror=()=>bad(Error('Cannot serialize PNG'));r.readAsDataURL(blob);},'image/png'));
              rows.push({tick:s.tick,now,position:s.avatar.position,branch:s.traversedBranch,inventory:s.inventory,encoded});
              if((name==='pickup'?s.inventory[branch==='lower'?'blue':'amber']===1:s.traversedBranch===branch)&&doneTick==null)doneTick=s.tick;
            }
            if((doneTick!=null && s.tick>=doneTick+8)||rows.length>=42||now-first>=2700){
              Promise.all(rows.map(async({encoded,...r})=>({...r,encoded:await encoded}))).then(resolve,reject);
            }else requestAnimationFrame(raf);
          }catch(e){reject(e);}};requestAnimationFrame(raf);
        }),{branch,name});
        const [rows]=await Promise.all([capture,act()]);const tag=`${caseId}_${name}`;
        let best=0,chain=0,last=-100,prevImg,initial;const samples=[];
        for(const r of rows){const bytes=Buffer.from(r.encoded,'base64');delete r.encoded;const img=PNG.sync.read(bytes);
          const file=join(dir,`${tag}-${String(r.tick).padStart(5,'0')}.png`);await writeFile(file,bytes);
          assert.equal(img.width,800);assert.equal(img.height,500);
          if(!initial){initial=img;const colors=new Set();for(let i=0;i<img.data.length;i+=256)colors.add(img.data.readUInt32BE(i));assert.ok(colors.size>=25,'blank or flat canvas capture');}
          const roi=[Math.round(img.width*.27),Math.round(img.height*.32),Math.round(img.width*.47),Math.round(img.height*.48)];
          const regionDelta=prevImg?differ(prevImg,img,roi):null;
          chain=r.tick-last>=1 && r.tick-last<=6 ? chain+1:1;best=Math.max(best,chain);last=r.tick;
          const descriptor={file,phase:`${branch}-${name}-tick-${r.tick}`,caseId,kind:'motion',series:tag,tick:r.tick};frames.push(descriptor);
          samples.push({...descriptor,...r,roi,regionDelta,sha256:hash(bytes)});prevImg=img;
        }
        const color=branch==='lower'?'blue':'amber';const transitionObserved=name==='pickup' ? samples.some(s=>s.inventory[color]===0)&&samples.some(s=>s.inventory[color]===1):
          samples.some(s=>!s.branch&&s.position[2]>=-7)&&samples.some(s=>s.branch===branch&&s.position[2]<-7);
        const movedM=Math.abs(samples.at(-1).position[2]-samples[0].position[2]);
        const opticalMotion=samples.filter(s=>s.regionDelta?.changedPixels>=50).length;
        const supported=best>=4 && transitionObserved && movedM>.3 && opticalMotion>=2;
        series.push({tag,branch,name,longestChainAtMostSixTicks:best,transitionObserved,movedM,opticalMotion,
          status:supported?'observed':'unknown',samples});
      }});
      assert.equal(run.attempt,0);const file=join(dir,caseId+'-trace.json');await save(file,run);cases.push(file);
    }finally{await ctx.close();}}
    const result={id,artifactVersion:frozen,frames,series,cases,notes:'Independent fresh direct runs using real keyboard, unaltered rAF. 800×500 raw WebGL canvas (no HTML HUD); direct same-rAF snapshot + optically sampled world region, not reconstructed from state. Criterion: ≥4 consecutive native samples 1–6 ticks apart, ≥0.3 m displacement, transition bracketed, ≥2 adjacent ROI pairs each changing ≥50 pixels at RGB threshold 12.'};
    await save(join(dir,'result.json'),result);await save(join(out,'dense-index.json'),{path:join(dir,'result.json'),id,artifactVersion:frozen});
    return result;
  }finally{await browser?.close();await server.close();}
}
if(process.argv[1] && resolve(process.argv[1])===here && process.argv[2]==='dense'){
  const dir=output(process.argv[3]);const r=await dense('P05',await prepare('P05',dir),dir);console.log(r.series.map(s=>[s.tag,s.samples.length,s.longestChainAtMostSixTicks,s.status]));
}

function attachClip(e,clip){
  assert.equal(e.id,clip.id);assert.equal(e.artifactVersion,clip.artifactVersion);assert.equal(e.gameDir,clip.gameDir);assert.equal(e.gatePath,clip.gatePath);
  // Put the explicitly requested high-cadence time series before older sparse
  // motion series; keep all earlier evidence, including its original ordering.
  const add=clip.frames.filter(f=>!e.frames.some(old=>old.file===f.file));
  if(add.length){const index=e.frames.findIndex(f=>f.kind==='motion');e.frames.splice(index<0?e.frames.length:index,0,...add);}
  const note=`Dense virtual-clock movement-only audit: ${clip.path}. Separate fresh normal entry; each full-page PNG was photographed while the simulation clock was paused (verified identical tick, position and game time before/after); 2–4 actual ticks between frames. Do not use these timings as real-clock soak or participant evidence.`;
  if(!e.notes.includes(note))e.notes.push(note);return e;
}
async function virtualClip(id,cfg,out){
  await verified(id,cfg.gameDir,cfg.gatePath);const tag=new Date().toISOString().replace(/[:.]/g,'-');
  const dir=join(out,'virtual-motion',tag);await mkdir(dir,{recursive:true});const server=await serveReference(0,cfg.gameDir);let browser;
  try{browser=await launch();const ctx=await browser.newContext({viewport,deviceScaleFactor:1});const page=await ctx.newPage();
    await page.clock.install({time:new Date('2020-01-01T00:00:00Z')});await page.clock.pauseAt(new Date('2020-01-01T00:00:10Z'));
    await page.goto(new URL('/',server.url).href,{waitUntil:'load'});await page.clock.runFor(100);
    const entry=await readState(page);assert.deepEqual(entry.avatar.position,[0,0,8]);assert.equal(entry.attemptId,0);assert.deepEqual(entry.inventory,{blue:0,amber:0});
    const frames=[],samples=[],inputs=[],series=[];
    const hold=async(key,fn)=>{const before=await readState(page);await page.keyboard.down(key);try{await fn();}finally{await page.keyboard.up(key);inputs.push({key,before,after:await readState(page)});}};
    const forwardTo=async(z)=>hold('w',async()=>{for(let i=0;i<130;i++){if((await readState(page)).avatar.position[2]<=z)return;await page.clock.runFor(48);}throw Error('forward target not reached');});
    await hold('a',()=>page.clock.runFor(250));await forwardTo(1.96);
    async function clip(name,n,interactAt){
      const group=[];const seriesId=`virtual-${tag}-lower-${name}`;
      await hold('w',async()=>{for(let i=0;i<n;i++){
        if(i){if(i===interactAt){const t=(await readState(page)).tick;await page.keyboard.press('e');inputs.push({key:'e',tick:t});}await page.clock.runFor(48);}
        const before=await readState(page);const file=join(dir,`${name}-${String(i).padStart(2,'0')}-tick-${before.tick}.png`);
        const png=await page.screenshot({path:file,timeout:30000});const after=await readState(page);
        assert.deepEqual(after,before,'virtual game advanced during screenshot');const delta=i?after.tick-group.at(-1).tick:null;assert.ok(!i||(delta>=2&&delta<=4));
        const f={file,phase:`lower-${name}-${String(i).padStart(2,'0')}`,tick:after.tick,caseId:'virtual_lower_normal',series:seriesId,kind:'motion',artifactVersion:frozen};
        frames.push(f);const sample={...f,delta,sha256:hash(png),before,after};samples.push(sample);group.push(sample);
      }});
      assert.equal(new Set(group.map(s=>s.sha256)).size,n);assert.ok(group[0].before.avatar.position[2]>group.at(-1).after.avatar.position[2]);
      series.push({series:seriesId,ticks:group.map(r=>r.tick),tickDeltas:group.slice(1).map(r=>r.delta),distinctFrames:n});return group;
    }
    const pickup=await clip('pickup',10,-1);assert.equal(pickup[0].before.inventory.blue,0);assert.equal(pickup.at(-1).after.inventory.blue,1);
    await forwardTo(-6.14);const door=await clip('door',12,3);assert.equal(door[0].before.doors.lower.locked,true);
    assert.ok(door.some(f=>f.after.doors.lower.passable&&!f.after.traversedBranch));assert.equal(door.at(-1).after.traversedBranch,'lower');
    await forwardTo(-17);const end=await readState(page);assert.equal(end.outcome,'victory');assert.equal(end.attemptId,0);
    const events=await readEvents(page,0);assert.equal(events.filter(e=>e.type==='attempt_restarted').length,0);
    const result={id,artifactVersion:frozen,gatePath:cfg.gatePath,gameDir:cfg.gameDir,urlPath:'/',clock:'virtual',browser:browser.version(),path:join(dir,'clip.json'),
      entry,end,events,inputs,series,frames,samples,notes:'Fresh default page, real native WASD/E; only the observation clock is stepped. Each PNG includes canvas and HTML HUD. Snapshot equality includes tick, browser time, avatar position, inventory, door and outcome before/after the full-page capture. No scenario/restart. Not a soak.'};
    await save(result.path,result);await save(join(out,'virtual-index.json'),{path:result.path,id,artifactVersion:frozen});return result;
  }finally{await browser?.close();await server.close();}
}
if(process.argv[1]&&resolve(process.argv[1])===here&&['virtual','merge-virtual'].includes(process.argv[2])){
  const dir=output(process.argv[3]),cfg=await prepare('P05',dir);const clip=process.argv[2]==='virtual'?await virtualClip('P05',cfg,dir):await json((await json(join(dir,'virtual-index.json'))).path);
  const file=join(dir,'evidence.json');const e=attachClip(await json(file),clip);await save(file,e);
  console.log(JSON.stringify({file,clip:clip.path,series:clip.series,totalFrames:e.frames.length,soak:e.soak.status},null,2));
}
