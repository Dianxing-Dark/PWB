import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { artifactDigest, digest } from '../browser-evaluation.mjs';
import { activeTime, auditSample, auditSoak, judgeShape, keyRound, main, qualify, totals } from './score.mjs';

const ids=['first-impression','art-coherence','motion-quality','decisions-control','pacing-challenge','learning-variation'];
const meta={id:'P05',artifactVersion:'a'.repeat(64)},model='test-model',browser='test-browser';
const rules={starts:6,minEligible:4,firstGameMs:90000,optionalGameMs:90000,maxTurnsPerPhase:24,activeTargetMs:10000};
const build={...meta,model,browser,rules,restartProtocol:'native-postwin-key-1'};
const state=(tick,x,attemptId=0)=>({attemptId,tick,outcome:'none',avatar:{position:[x,0,8]},doors:{lower:{passable:false}},traversedBranch:null});
const action=(key,ms,before,after,phase='first',intervals=[])=>({key,ms,before,after,phase,intervals,activeMs:intervals.reduce((s,x)=>s+x[3],0)});
const ev=(sequence,type,tick,data,attemptId=0)=>({sequence,type,attemptId,tick,data});
const save=(p,o)=>writeFile(p,JSON.stringify(o));
function sample(run,choice,base='/test',identity=meta){
  let stateNow=state(0,0),idx=0;const t={...identity,run,kind:'natural',model,browser,clock:'virtual',initial:stateNow,turns:[],actions:[],frames:[],events:[],reached:false,eligible:false,continued:false,choice:null,activeMs:0};
  function frame(phase){const f={file:join(base,run,`${idx++}.png`),phase,attempt:stateNow.attemptId,tick:stateNow.tick,outcome:stateNow.outcome};t.frames.push(f);return f.file;}
  function turn(phase,actions){t.turns.push({file:frame(phase),model,phase,requestId:`${run}-${idx}`,decision:{stop:!actions.length,reason:'test decision',actions}});}
  if(choice){turn('first',[{key:'w',ms:100}]);const firstWin={...state(6,0),outcome:'victory',traversedBranch:'lower',doors:{lower:{passable:true}}};
    t.actions.push(action('w',100,stateNow,firstWin));stateNow=firstWin;t.firstWin=firstWin;t.reached=true;
    t.events.push(ev(1,'inventory_changed',2,{color:'blue',action:'pickup'}),ev(2,'door_state_changed',4,{doorId:'lower',passable:true}),ev(3,'outcome_changed',6,{outcome:'victory'}));
    t.postWinProbe={...identity,protocol:build.restartProtocol,origin:1,endOrigin:1,navigations:0,key:'r',before:firstWin,after:state(2,0,1),moved:state(11,.3,1),
      inputs:[{trusted:true,code:'KeyR',attempt:0,tick:6},{trusted:true,code:'KeyD',attempt:1,tick:2}],events:[...t.events,ev(4,'attempt_restarted',0,{},1)]};
    t.choice=choice;t.offer={frame:frame('milestone'),model,requestId:`offer-${run}`,content:{choice,reason:'my choice'}};t.eligible=true;
    if(choice==='continue'){
      turn('optional',[{key:'r',ms:50},{key:'wait',ms:50},{key:'d',ms:100}]);
      const fresh=state(2,0,1),idle=state(5,0,1),moved=state(12,.4,1);
      t.actions.push(action('r',50,stateNow,fresh,'optional'),action('wait',50,fresh,idle,'optional'),action('d',100,idle,moved,'optional',[[1,5,12,100]]));
      t.events.push(ev(4,'attempt_restarted',0,{reason:'retry'},1));stateNow=moved;t.activeMs=100;t.continued=true;turn('optional',[]);t.end='player-stopped';
    }else t.end='exit';
  }else{turn('first',[]);t.end='player-stopped';}
  frame('end');t.final=stateNow;return t;
}

test('actual decision receipts, both terminal witnesses, and a native post-win choice are necessary',()=>{
  const t=sample('start-1','continue');assert.equal(auditSample(t,build,t.run).activeMs,100);
  for(const change of [r=>r.error='timeout',r=>r.events.splice(2,1),r=>r.firstWin={...r.firstWin,tick:7},r=>r.offer.frame='unrelated',r=>r.offer.content.reason='',r=>r.offer.content.choice='exit',r=>r.actions[0].key='wait',r=>r.events[3].attemptId=4,r=>r.eligible=false,r=>r.activeMs=120,r=>r.actions.at(-1).after.avatar.position[0]=0,r=>r.end='tool-turn-budget',r=>r.id='P02']){
    const r=structuredClone(t);change(r);assert.throws(()=>auditSample(r,build,t.run));}
  const exit=sample('start-2','exit');assert.deepEqual([auditSample(exit,build,exit.run).eligible,exit.activeMs],[true,0]);
  assert.equal(auditSample(sample('start-3',null),build,'start-3').activeMs,null);
});

test('an invalid console offer cannot erase a verified victory or manufacture a retention choice',()=>{
  const t=sample('start-1','exit'),b={...build,model:'codex-native-blind-1'};t.model=b.model;t.turns.forEach(x=>x.model=t.model);
  t.error="invalid ['exit','continue'].includes(res.content.choice)";t.frames.pop();t.choice=null;t.eligible=false;delete t.offer;
  assert.throws(()=>auditSample(t,b,t.run));const prefix=r=>auditSample(r,b,r.run,60,'unknown',true);
  assert.deepEqual([prefix(t).won,prefix(t).eligible,prefix(t).choice,prefix(t).activeMs],[true,false,null,null]);
  for(const change of [r=>r.events.pop(),r=>r.turns[0].decision.actions[0].key='d',r=>r.postWinProbe.endOrigin++,r=>r.frames.at(-1).tick++,r=>r.error='timeout before terminal',r=>r.actions[0].phase='optional']){
    const v=structuredClone(t);change(v);assert.throws(()=>prefix(v));}
});

test('sample semantics: min(slice,tick time), including 7 ticks in 100 ms and a partial tail; exclude idle/R/terminal/overlaps',()=>{
  const a=action('d',150,state(0,0),state(10,.8),'optional',[[0,0,7,100],[0,7,10,50]]);
  assert.equal(activeTime(a,60,[]),150);
  const five=action('d',100,state(0,0),state(5,.4),'optional',[[0,0,5,5000/60]]);assert.equal(activeTime(five,60,[]),5000/60);
  for(const change of [r=>r.key='r',r=>r.key='wait',r=>r.phase='first',r=>r.before.outcome='victory',r=>r.intervals[1][0]=1,r=>r.intervals[1][1]=6,r=>r.intervals[1][2]=12,r=>r.intervals[0][3]=115,r=>r.intervals[1][3]=90,r=>r.activeMs=300,r=>r.after.avatar.position=[0,0,8],r=>r.key='e']){
    const v=structuredClone(a);change(v);assert.throws(()=>activeTime(v,60,[]));}
});

test('judge requires all six item IDs once; null is not a zero or string level',()=>{
  const j={...meta,model,rubricVersion:'experience-cards-1',items:ids.map((id,i)=>({id,level:i===1?0:null,reason:'observed or missing',frames:[]}))};judgeShape(j,meta);
  for(const change of [r=>r.items.pop(),r=>r.items[1].id=ids[0],r=>r.items[0].level=5,r=>r.items[0].level='0',r=>r.items[0].level=.5,r=>r.items[0].level=undefined,r=>r.id='P06']){
    const r=structuredClone(j);change(r);assert.throws(()=>judgeShape(r,meta));}
  assert.deepEqual(totals([{weight:5,fraction:0},{weight:5,fraction:null},{weight:10,fraction:.5}]),{earned:5,weight:15,lower:5,upper:10,full:false});
});

test('a green summary cannot mask missing functional or journey cases, or a product failure',()=>{
  const plan={cases:[{id:'f',stage:'functional'},{id:'j',stage:'journey'}],requiredJourneyCases:['j']};
  const g={recordKind:'run',summary:{strictTaskSuccess:true,journeys:{planned:1,passed:1}},cases:[{caseId:'f',status:'pass'},{caseId:'j',status:'pass'}]};
  assert.equal(qualify(g,plan).status,'PASS');for(const c of g.cases)assert.equal(qualify({...g,cases:[c]},plan).status,'UNKNOWN');
  for(const status of ['fail','product_blocked']){g.cases[0].status=status;assert.equal(qualify(g,plan).status,'FAIL');}
});

function keyCycle(i){const b=i%2?'upper':'lower',c=i%2?'amber':'blue',miss=i%4>=2;
  const stage=(name,tick,props={})=>({name,tick,attemptId:i,now:tick*1000/60,timeOrigin:123,outcome:'none',doors:{[b]:{locked:true}},inventory:{[c]:0},avatar:{position:[0,0,8]},traversedBranch:null,...props});
  return {attempt:i,miss,branch:b,inputs:[{key:'w',downMs:10,upMs:20},{key:'e'}],stages:[stage('entry',0),...(miss?[stage('lock-rejected',10),stage('blocked-forward',30)]:[]),stage('key-collected',40,{inventory:{[c]:1}}),stage('lock-open',50,{doors:{[b]:{passable:true}}}),stage('past-gate',60,{traversedBranch:b,avatar:{position:[0,0,-8]}}),stage('victory',70,{traversedBranch:b,outcome:'victory'})],events:[...(i?[ev(1,'attempt_restarted',0,{reason:'retry'},i)]:[]),ev(2,'inventory_changed',40,{action:'pickup',color:c},i),ev(3,'door_state_changed',50,{doorId:b,passable:true},i),ev(4,'outcome_changed',70,{outcome:'victory'},i)]};}
test('key route counts are disjoint completions, not a rejection, elapsed duration, or another attempt’s win',()=>{
  assert.deepEqual([0,1,2,3].map(i=>keyRound(keyCycle(i),i,123)),[0,0,1,2]);
  for(const change of [r=>r.events.at(-1).attemptId=3,r=>r.events.pop(),r=>r.stages.splice(2,1),r=>r.events.shift(),r=>r.stages.at(-1).timeOrigin=321,r=>r.stages.at(-1).traversedBranch='upper',r=>r.events.push({...r.events.at(-1),sequence:5})]){
    const q=keyCycle(2);change(q);assert.throws(()=>keyRound(q,2,123));}
});

async function fixture(t){
  const dir=await mkdtemp(join(tmpdir(),'pwb-score-'));t.after(()=>rm(dir,{recursive:true,force:true}));const bd=join(dir,'model/P05'),game=join(dir,'game'),gatePath=join(dir,'gate.json');await mkdir(game);await mkdir(bd,{recursive:true});await writeFile(join(game,'index.html'),'test artifact');
  const artifactVersion=await artifactDigest(game), identity={id:'P05',artifactVersion};const e={...identity,gameDir:game,gatePath,frames:[],soak:{status:'unknown'}};
  const plan=JSON.parse(await readFile(new URL('../../pilot/evaluator/P05.json',import.meta.url)));const bytes='auditable test data';await writeFile(join(dir,'test.json'),bytes);
  const gate={taskId:'P05',artifactVersion,recordKind:'run',schemaVersion:'pilot-0.1',browserVersion:browser,evaluatorVersion:'fixture',runId:'test',seed:0,summary:{strictTaskSuccess:true,journeys:{planned:2,passed:2},functionalInterval:[1,1],functionalCoverage:1,visualCoverage:0},cases:plan.cases.map(c=>({caseId:c.id,status:'pass',reason:'verified in fixture',evidenceRefs:['test']})),evidence:[{id:'test',evidenceType:'event_log',evidenceSource:'chromium',storagePath:'test.json',contentDigest:digest(bytes),simulationTick:0,sequenceIndex:0,browserMonotonicMs:0}]};
  const ep=join(dir,'evidence.json'),jp=join(dir,'judge.json');await save(ep,e);await save(gatePath,gate);await save(join(bd,'build.json'),{...build,...identity,gatePath});
  const index={...identity,starts:[],restartProtocol:build.restartProtocol};
  for(const [i,c] of ['continue','exit','exit','exit',null,null].entries()){
    const run=`start-${i+1}`,r=sample(run,c,bd,identity);await mkdir(join(bd,run));for(const f of r.frames)await writeFile(f.file,'original PNG bytes '+f.file);await save(join(bd,run,'trace.json'),r);
    index.starts.push(Object.fromEntries(['run','reached','choice','eligible','continued','activeMs','end'].map(k=>[k,r[k]])));
  }
  await save(join(bd,'index.json'),index);await save(jp,{...identity,model,rubricVersion:'experience-cards-1',items:ids.map(id=>({id,level:null,reason:'No evidence',frames:[]})),requests:[],evidenceIndex:{}});
  return {dir,bd,ep,jp,gate,gatePath,index,run:name=>main([ep,bd,jp,join(dir,name+'.md')])};
}
test('CLI: 11 bounded rows; denominator includes exits but not misses; six independent starts; never overwrite',async t=>{
  const f=await fixture(t),r=await f.run('first');assert.equal(r.qual.status,'PASS');assert.equal(r.rows.length,11);assert.equal(r.total.weight,10);
  assert.equal(r.rows.at(-2).fraction,.25);assert.equal(r.rows.at(-1).fraction,.0025);assert.equal(r.soak.ok,false);
  const path=join(f.dir,'first.md'),md=await readFile(path,'utf8');assert.match(md,/eligible denominator 4/);assert.match(md,/No point total published/);await assert.rejects(f.run('first'),{code:'EEXIST'});assert.equal(await readFile(path,'utf8'),md);
  await mkdir(join(f.bd,'start-7'));assert.equal((await f.run('extra')).rows.at(-2).fraction,null);await rm(join(f.bd,'start-7'),{recursive:true});
  const p=join(f.bd,'start-4/trace.json'),s=JSON.parse(await readFile(p));s.error='model error';await save(p,s);assert.equal((await f.run('three')).rows.at(-1).fraction,null);
  f.gate.cases.find(c=>c.caseId==='finish_upper').status='fail';await save(f.gatePath,f.gate);assert.equal((await f.run('fail')).qual.status,'FAIL');assert.match(await readFile(join(f.dir,'fail.md'),'utf8'),/Qualification FAIL/);
});

test('judge packet beside judge.json: matching F-id and hash required even for an evidenced zero',async t=>{
  const f=await fixture(t),e=JSON.parse(await readFile(f.ep)),j=JSON.parse(await readFile(f.jp));
  const file=join(f.dir,'entry.png'),bytes=Buffer.from('89504e470d0a1a0a','hex');await writeFile(file,bytes);e.frames=[{file,kind:'entry',phase:'entry',tick:0}];await save(f.ep,e);
  const folder=join(f.dir,'final-judges/playthrough');await mkdir(folder,{recursive:true});const pp=join(folder,'P05-packet.json'),jp=join(folder,'P05.json');await save(pp,e);
  Object.assign(j.items[0],{level:0,frames:['F001']});j.evidenceIndex.F001={packetIndex:0,sha256:digest(bytes)};j.requests.push({item:ids[0],frames:['F001'],requestId:'test'});await save(jp,j);
  const run=async name=>(await main([f.ep,f.bd,jp,join(f.dir,name+'.md')])).rows[0];
  assert.equal((await run('match')).fraction,0);await writeFile(file,'different bytes');assert.equal((await run('mismatch')).fraction,null);
  await writeFile(file,bytes);await save(pp,{...e,frames:[]});assert.equal((await run('removed')).fraction,null);
  await save(pp,{...e,id:'P02'});assert.equal((await run('foreign')).fraction,undefined);
});

test('real 600 s soak requires both clocks, one page/navigation and distinct final cycles with native restarts',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'pwb-soak-'));t.after(()=>rm(dir,{recursive:true,force:true}));const folder=join(dir,'soak');await mkdir(folder);
  const common={...meta,status:'completed',clock:'real',browserPages:1,elapsedMs:600000},e={...meta,soak:{...common,normal:10,recoveries:[10,10]}};
  const raw={...common,normal:20,recoveries:[],browserElapsedMs:600000,navigations:1,timeOrigin:123,restarts:39,errors:[],attempts:[]};
  for(let i=0;i<40;i++){const q=keyCycle(i),fromMs=i*15000,toMs=fromMs+15000,record=join(folder,`cycle-${i}.json`);
    for(const s of q.stages)s.now=fromMs+s.tick*15000/70;
    for(const ev of q.events)ev.sequence+=i*10;
    if(q.miss)raw.recoveries.push(Math.round(toMs-q.stages.find(s=>s.name==='lock-rejected').now));
    raw.attempts.push({attempt:i,branch:q.branch,miss:q.miss,record,fromMs,toMs,exitTick:70});await save(record,q);
  }
  const file=join(folder,'result.json'),audit=async r=>{await save(file,r);return auditSoak(e,dir);};
  const result=await audit(raw);assert.equal(result.ok,true,result.reason);assert.deepEqual(result.counts,[20,10,10]);
  for(const change of [r=>r.clock='virtual',r=>r.browserPages=2,r=>r.navigations=2,r=>r.elapsedMs=599999,r=>r.browserElapsedMs=599999,r=>r.restarts--,r=>r.status='unknown',r=>r.normal=40,r=>r.artifactVersion='other',r=>r.errors=['crash'],r=>r.attempts[4]=r.attempts[0],r=>r.recoveries=[10,10]]){
    const r=structuredClone(raw);change(r);assert.equal((await audit(r)).ok,false);}
  // A separately generated, slower but complete 600 s run covers time even if
  // the repeat quotas are not saturated. Never promote its counts to ten.
  const slow={...raw,attempts:[],normal:4,recoveries:[],restarts:7};
  for(let i=0;i<8;i++){
    const q=keyCycle(i),fromMs=i*75000,toMs=fromMs+75000,record=join(folder,`slow-${i}.json`);
    for(const s of q.stages)s.now=fromMs+s.tick*75000/70;
    for(const ev of q.events)ev.sequence+=i*10;
    if(q.miss)slow.recoveries.push(Math.round(toMs-q.stages.find(s=>s.name==='lock-rejected').now));
    slow.attempts.push({attempt:i,branch:q.branch,miss:q.miss,record,fromMs,toMs,exitTick:70});await save(record,q);
  }
  e.soak.normal=4;e.soak.recoveries=[2,2];const partial=await audit(slow);assert.ok(partial.ok,partial.reason);assert.deepEqual(partial.counts,[4,2,2]);
});

test('P06 accepts a verified replayable build; terminal-only, unknown and mismatch do not enter the denominator',()=>{
  const t=sample('start-1','exit'),b={...build,id:'P06'};t.id=b.id;
  t.firstWin.emitter={active:false};t.firstWin.worker={rescued:true};t.events[0]=ev(1,'emitter_changed',2,{active:false});t.events[1]=ev(2,'rescue_changed',4,{rescued:true});t.events[2].data.cause='exit';
  assert.throws(()=>auditSample(t,b,t.run));t.postWinProbe.id='P06';assert.equal(auditSample(t,b,t.run).eligible,true);
  t.postWinProbe.after=t.firstWin;t.postWinProbe.events=t.events;assert.throws(()=>auditSample(t,b,t.run));
  delete t.offer;t.choice=null;t.eligible=false;t.end='no-native-postwin-restart';const s=auditSample(t,b,t.run);
  assert.equal(s.won,true);assert.equal(s.offered,false);assert.equal(s.eligible,false);assert.equal(s.activeMs,null);
  t.postWinProbe.endOrigin++;assert.throws(()=>auditSample(t,b,t.run));t.end='postwin-capability-unknown';assert.equal(auditSample(t,b,t.run).capability,'unknown');
});
