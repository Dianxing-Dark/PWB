// Fresh registered natural panels. Never pool seats/player classes; a prior receipt
// is permitted for an unchanged visual item only when the actual request matches.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,access} from 'node:fs/promises';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {judgePacket} from './judge.mjs';
import {receiptClient} from './formal.mjs';
import {main as score,auditSoak} from './score.mjs';
import {createP04Model} from '../p04-model.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url)), batch=join(root,'runs/agent-cohort-001'),archive=join(root,'runs/experience-formal-003');
const report=join(root,'experiments/agent-cohort-001');
const read=async p=>JSON.parse(await readFile(p)),save=(p,d)=>writeFile(p,JSON.stringify(d,null,2)+'\n',{flag:'wx'});
const exists=async p=>{try{await access(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}};
const hash=o=>createHash('sha256').update(JSON.stringify(o)).digest('hex');
async function registerSeats(bd){
  const build=await read(join(bd,'build.json')),starts=[];assert.equal(build.playerProtocol,'codex-console-1');
  for(let i=1;i<=6;i++){
    const run=`start-${i}`,t=await read(join(bd,run,'trace.json'));assert.equal(t.run,run);assert.equal(t.artifactVersion,build.artifactVersion);assert.equal(t.model,build.model);
    assert.ok(t.turns.every(a=>a.origin==='interactive-controller-receipt-not-provider-id'&&a.rawInput&&a.requestId.startsWith(`codex-seat-${i}-`)));
    starts.push(Object.fromEntries(['run','reached','choice','eligible','continued','activeMs','end','error'].filter(k=>t[k]!==undefined).map(k=>[k,t[k]])));
  }const f=join(bd,'index.json'),index={id:build.id,artifactVersion:build.artifactVersion,restartProtocol:build.restartProtocol,starts};
  if(await exists(f))assert.deepEqual(index,await read(f));else await save(f,index);
}
export async function panel(player,id,revision){
  assert.ok(['qwen','codex'].includes(player)&&['P01','P02','P06'].includes(id));
  const typed=revision==='--typed-intent',prefix=revision==='--audit-first-win';
  assert.ok(!revision||(typed&&player==='qwen'&&id==='P02')||(prefix&&player==='codex'&&id==='P01'));
  const base=player==='codex'?join(batch,'codex-panel'):batch,bd=join(base,'model',id),work=join(base,typed?'judged-typed-intent':'judged'),pp=join(work,`${id}-packet.json`),jp=join(work,`${id}.json`);
  if(prefix)assert.ok(await exists(jp),'prefix verification is offline and cannot create new judgments');
  const ep=id==='P06'?join(batch,'rescue-repeat/evidence.json'):join(root,'runs/pwb-exp-dec06/plates',id,'evidence.json');
  const e=await read(ep),build=await read(join(bd,'build.json'));assert.equal(e.artifactVersion,build.artifactVersion);assert.equal(build.playerProtocol,player==='qwen'?'visual-memory-1':'codex-console-1');
  const soak=await auditSoak(e,dirname(ep));assert.ok(soak.ok,soak.reason);
  if(player==='codex')await registerSeats(bd);
  await mkdir(work,{recursive:true});if(!await exists(pp))execFileSync(process.execPath,[join(root,'scripts/experience/packet.mjs'),ep,bd,pp]);
  const p=await read(pp),stats={fresh:0,reused:0};assert.equal(p.artifactVersion,e.artifactVersion);
  if(!await exists(jp)){
    const model='qwen4-max',cache=join(work,'receipts');await mkdir(cache,{recursive:true});let client;
    const send=async req=>{client??=createP04Model(model);return client(req);};
    let prev;
    if(id!=='P06'){const oldp=await read(join(archive,`${id}-packet.json`)),oldj=await read(join(archive,`${id}.json`));assert.equal(oldp.artifactVersion,p.artifactVersion);assert.equal(oldj.packetDigest,hash(oldp));
      prev={dir:join(archive,'item-receipts'),scope:`${id}:${hash(oldp)}:grading`,ids:oldj.requests.map(r=>r.requestId)};}
    const scope=`${player}:${id}:${hash(p)}:grading`;let repair;
    if(typed){const oldDir=join(base,'judged'),oldp=await read(join(oldDir,`${id}-packet.json`)),oldj=await read(join(oldDir,`${id}.json`));
      const strip=x=>{const q=structuredClone(x);delete q.intentProjection;for(const key of ['choice','pacing'])for(const r of q.pairEvidence[key])r.action=r.action.split('；操作前自述')[0];return q;};
      assert.deepEqual(strip(p),strip(oldp));assert.equal(oldj.packetDigest,hash(oldp));
      for(const target of ['decisions-control','pacing-challenge'])assert.ok(oldj.items.find(r=>r.id===target)?.level===null&&!oldj.requests.some(r=>r.item===target));
      repair={dir:join(oldDir,'receipts'),scope:`${player}:${id}:${hash(oldp)}:grading`,ids:oldj.requests.map(r=>r.requestId)};}
    const j=await judgePacket(p,{isolateInvalidGrades:true,callModel:req=>{const target=['decisions_control','pacing_challenge'].includes(req.name);
      return receiptClient(cache,scope,send,stats,repair?(target?undefined:repair):['first_impression','art_coherence','motion_quality'].includes(req.name)?prev:undefined)(req);}});
    await save(jp,{...j,cohort:player,receiptCounts:stats});
  }
  const folder=join(report,typed?`${player}-typed-intent`:prefix?`${player}-first-win`:player);await mkdir(folder,{recursive:true});const md=join(folder,id+'.md');
  const d=await score([ep,bd,jp,md]);const ss=d.cohort.samples,valid=ss.filter(s=>s.eligible),wins=ss.filter(s=>s.won).length;
  const raw={id,player:build.model,playerProtocol:build.playerProtocol,artifactVersion:e.artifactVersion,gate:d.qual.status,starts:d.cohort.independent,completeRegistry:d.cohort.complete,
    valid:valid.length,wins,offers:ss.filter(s=>s.offered).length,continues:valid.filter(s=>s.continued).length,earned:d.total.earned,coveredWeight:d.total.weight,bounds:[d.total.lower,d.total.upper],
    score:d.qual.status==='PASS'&&wins>0&&d.cohort.complete&&d.total.full?d.total.earned:null,
    samples:ss.map(({requestIds,...s})=>({...s,requests:requestIds?.length})),items:d.rows.map(r=>({id:r.id,name:r.name,weight:r.weight,points:r.fraction==null?null:r.fraction*r.weight,reason:r.note})),
    soak:{verified:d.soak.ok,counts:d.soak.counts,checkedMs:d.soak.checkedMs},sources:{judge:jp,packet:pp,native:ep,cohort:bd}};
  await save(join(folder,id+'.json'),raw);console.log(player,id,`${wins}/${raw.starts} natural wins; ${valid.length} choices; score`,raw.score??'not released');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await panel(...process.argv.slice(2));
