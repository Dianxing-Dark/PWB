import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { byId, games } from '../campaign/games.mjs';
import { startBrowser, artifactDigest } from './browser-evaluation.mjs';
import { createP04Model } from './p04-model.mjs';
import { serveReference } from './server.mjs';
import { qualifyCampaign } from './campaign-qualification.mjs';
import { collectContrasts } from './campaign-contrast.mjs';
import { playSeat } from './campaign-agent.mjs';
import { scoreCampaign, scoreMatchedOpportunity, judgeCampaign, markdown } from './campaign-score.mjs';
import { fixtures } from './campaign-fixtures.mjs';
import { tokenFor } from './campaign-native.mjs';
import { advance, initial } from '../campaign/engine.mjs';
import { checkArtifact } from './artifact-preflight.mjs';
import { auditRender } from './campaign-render-integrity.mjs';
import { checkCodexJudgeAvailability, createCodexJudgeModel } from './campaign-codex-judge.mjs';

const { values: cli } = parseArgs({options:{ games:{type:'string'},out:{type:'string'},
  seats:{type:'string',default:'6'},workers:{type:'string',default:'4'},batches:{type:'string',default:'14'},
  'model-workers':{type:'string',default:'6'},'agent-only':{type:'boolean'}, 'duration-ms':{type:'string',default:'600000'},
  builds:{type:'string'},rubrics:{type:'string'},'matched-opportunity':{type:'boolean'},'codex-second-judge':{type:'boolean'},offline:{type:'boolean'},help:{type:'boolean'} }});
if(cli.help || !cli.games || !cli.out){
  console.log('Usage: node scripts/evaluate-campaign-experience.mjs --games=all|G03,G06 --out=NEW-DIR [--builds=OPENCODE-RUN-DIRECTORY] [--rubrics=JSON-DIRECTORY] [--matched-opportunity] [--codex-second-judge] [--offline | --agent-only] [--seats=6] [--workers=4] [--model-workers=6] [--batches=14] [--duration-ms=600000]');
  process.exit(cli.help?0:1);
}
const integer=(key,min,max)=>{
  const n=Number(cli[key]); assert(Number.isInteger(n)&&n>=min&&n<=max,`${key} must be between ${min} and ${max}`);return n;
};
const count=integer('seats',1,12), workers=integer('workers',1,20), modelWorkers=integer('model-workers',1,20), batches=integer('batches',1,40);
const durationMs=integer('duration-ms',0,900000);
const ids=cli.games==='all'?games.map(g=>g.id):cli.games.split(',');
assert(ids.length&&new Set(ids).size===ids.length&&ids.every(id=>Object.hasOwn(byId,id)),'Unknown or duplicate game ID');
assert(!(cli.offline&&cli['agent-only']),'--offline cannot be combined with --agent-only');
assert(!(cli.offline&&cli['codex-second-judge']),'The Codex sidecar is an online judge');
assert(!(cli['matched-opportunity']&&(cli.offline||cli['agent-only'])),'Matched opportunity is a separate online experience outcome');
const files=['campaign-freight-survey','campaign-network-operations','campaign-pursuit'];
const cards=Object.assign({},...(await Promise.all(files.map(f=>import(`../pilot/experience/${f}.mjs`)))).map(module=>module.cards));
if(cli.rubrics)for(const id of ids)cards[id]=JSON.parse(await readFile(join(resolve(cli.rubrics),`${id}.json`),'utf8'));
assert.deepEqual(Object.keys(cards).sort(),games.map(g=>g.id));
const criteria=['appeal','coherence','feedback','decisions','pacing','learning'];
const text=x=>typeof x==='string'&&x.trim().length>0;
for(const [id,c] of Object.entries(cards)) {
  assert(text(c.gate)&&c.milestones?.length>=2&&c.milestones.every(text)&&text(c.deviations?.primary)&&text(c.deviations?.secondary),id);
  assert(criteria.every(k=>c.items[k]?.length===3&&c.items[k].every(text)),`${id}: incomplete rubric anchors`);
}
const out=resolve(cli.out);
const save = (path,x) => writeFile(path,typeof x==='string'?x:JSON.stringify(x,null,2)+'\n',{flag:'wx'});
const coreFiles=['scripts/evaluate-campaign-experience.mjs','scripts/campaign-agent.mjs','scripts/campaign-native.mjs','scripts/campaign-contrast.mjs',
  'scripts/campaign-score.mjs','scripts/campaign-fixtures.mjs','scripts/campaign-qualification.mjs','scripts/campaign-observation.mjs',
  'scripts/campaign-rubric-probes.mjs',
  'scripts/campaign-render-integrity.mjs','scripts/campaign-codex-judge.mjs',
  'scripts/p04-model.mjs','scripts/server.mjs','campaign/engine.mjs','campaign/games.mjs','package-lock.json',
  ...files.map(f=>`pilot/experience/${f}.mjs`)];
const hash = createHash('sha256');
for (const path of coreFiles) hash.update(path).update(await readFile(path));
const source=resolve('campaign');
const generated=Boolean(cli.builds);
async function getBuild(id){
  if(!generated) return null;
  const root=resolve(cli.builds);
  try {
    await stat(join(root,id,'build.json'));
    return JSON.parse(await readFile(join(root,id,'build.json'),'utf8'));
  } catch(e){if(e.code!=='ENOENT')throw e;}
  try {return JSON.parse(await readFile(join(root,'build-index.json'),'utf8')).builds.find(row=>row.id===id)??null;}
  catch(e){if(e.code!=='ENOENT')throw e;return null;}
}
const artifactVersion=generated?null:await artifactDigest(source);
const evaluatorVersion=hash.digest('hex');
const rawModel = cli.offline ? null : createP04Model('qwen4-max');
const codexStatus=cli['codex-second-judge']?await checkCodexJudgeAvailability().then(info=>({available:true,...info}),e=>({available:false,reason:e.message})):null;
const codex=codexStatus?.available?createCodexJudgeModel():null;
const waiting=[];
let inFlight=0;
const model=rawModel&& (async x=>{
  if(inFlight>=modelWorkers) await new Promise(resolve=>waiting.push(resolve));
  else inFlight++;
  try{
    try{return await rawModel(x);}
    catch(e){if(!(e instanceof SyntaxError))throw e;return await rawModel({...x,maxTokens:(x.maxTokens??1000)*2});}
  }
  finally{const next=waiting.shift();if(next)next();else inFlight--;}
});
await mkdir(out);
const snapshot=join(out,'frozen-reference');
if(!generated) {
  await cp(source,snapshot,{recursive:true,force:false,errorOnExist:true});
  assert.equal(await artifactDigest(snapshot),artifactVersion,'Reference changed while freezing');
}
const server=generated?null:await serveReference(0,snapshot);
const results = new Array(ids.length);
let browser;
function outcome(error){return {status:'unknown',reason:error.message};}
try {
  ({browser}=await startBrowser());
  await save(join(out,'run.json'),{version:'pwb-campaign-experience-v0.1',ids,startedAt:new Date().toISOString(),
    mode:cli.offline?'offline':cli['agent-only']?'agent-only':'formal',model:rawModel?'qwen4-max':null,
    browser:browser.version(),artifactVersion,evaluatorVersion,seats:count,batches,durationMs,minEligible:4,
    artifact:generated?null:'frozen-reference',source:generated?'OpenCode':'reference',codexStatus,
    matchedOpportunity:Boolean(cli['matched-opportunity']),rubricOverrides:Boolean(cli.rubrics)});
  let pending=0;
  async function evaluate(i){
    const id=ids[i],game=byId[id],card=cards[id], dir=join(out,id);
    await mkdir(dir);
    await save(join(dir,'rubric.json'),card);
    let hosted=server, digest=artifactVersion;
    try {
    const build=await getBuild(id);
    const reportResult = async (qualified,judgments,seats) => {
      await save(join(dir,'judgments.json'),judgments);
      const report={...scoreCampaign({game,card,qualified,judgments,seats}),artifactVersion:digest,evaluatorVersion,
        buildStatus:generated?(build?.status??'not_delivered'):null,source:generated?'OpenCode':'reference'};
      await save(join(dir,'score.json'),report);
      await save(join(dir,'report.md'),markdown(report));
      results[i]={id,gate:report.gate,score:report.score,interval:report.interval,measured:report.measuredItems,cohort:report.cohort,
        artifactVersion:digest,buildStatus:report.buildStatus};
      await save(join(dir,'result.json'),results[i]);
      console.log(`${id} ${report.gate} ${report.measuredItems}/11 measured ${report.score??report.interval?.join('–')??'unscored'}`);
    };
    if(generated&&build?.status!=='delivered') {
      const failed={status:'unknown',reason:'OpenCode artifact not delivered',buildStatus:build?.status??'not_delivered'};
      await save(join(dir,'qualification.json'),failed); await reportResult(failed,{},[]); return;
    }
    if(generated) {
      const buildRoot=resolve(cli.builds), src=resolve(buildRoot,build.artifact), frozen=join(dir,'frozen-build');
      assert(src.startsWith(buildRoot+sep));assert.equal(build.artifact,`${id}/artifact`);
      assert((await checkArtifact(src)).pass,'OpenCode artifact did not pass local package preflight');
      await cp(src,frozen,{recursive:true,force:false,errorOnExist:true});
      digest=await artifactDigest(frozen);assert.equal(digest,build.artifactVersion,'OpenCode artifact changed after generation');
      hosted=await serveReference(0,frozen);
    }
    const url=`${hosted.url}?game=${id}`;
    // Reject incompatible generated work before spending API requests or soak time.
    const gate=generated?await qualifyCampaign({browser,url,game,out:dir,durationMs:0,targetCycles:1,generated}).catch(outcome):null;
    if(gate){
      await save(join(dir,'preliminary-gate.json'),gate);
      if(gate.status!=='pass'){await save(join(dir,'qualification.json'),gate);await reportResult(gate,{},[]);return;}
      const render=await auditRender({browser,url,game,out:dir}).catch(outcome);
      await save(join(dir,'render-integrity.json'),render);
      if(render.status!=='pass'){
        const failed={...gate,status:render.status,render};await save(join(dir,'qualification.json'),failed);await reportResult(failed,{},[]);return;
      }
    }
    const q=cli['agent-only']?Promise.resolve(gate??{status:'unknown',reason:'Agent-only suite; qualification not requested.'})
      : gate&&durationMs===0?Promise.resolve(gate):qualifyCampaign({browser,url,game,out:dir,durationMs,targetCycles:durationMs===0?1:10,generated}).catch(outcome);
    // Browser gates and API requests are independent. Save each completed seat even if a later stage fails.
    const players=(async()=>{
      if(!model) return [];
      const p=join(dir,'players');await mkdir(p);
      const sessions=[];
      for(let k=0;k<count;k++){
        const seatId=`seat-${String(k+1).padStart(2,'0')}`,seatDir=join(p,seatId);
        await mkdir(seatDir);
        const session=await playSeat({browser,url,game,out:seatDir,model,seatId,batches,generated}).catch(e=>({seatId,firstClear:false,error:e.message}));
        await save(join(seatDir,'session.json'),session);sessions.push(session);
        console.log(`${id} ${seatId}: clears=${session.summary?.clears??0}/3 choice=${session.continuation?.choice??'-'}${session.error?' error='+session.error:''}`);
      }
      return sessions;
    })();
    const control=cli['agent-only']?Promise.resolve(null):collectContrasts({browser,url,game,out:dir,generated}).catch(outcome);
    const controlSaved=control.then(async c=>{if(c)await save(join(dir,'controlled.json'),c);return c;});
    const firstItems=['appeal','coherence','feedback','decisions','pacing'];
    const early=async judge=>{
      const controlled=await controlSaved;
      return judge&&controlled?.entry&&(gate===null||gate.status==='pass') ?
        judgeCampaign({model:judge,game,card,out:dir,controlled,seats:[],itemIds:firstItems}) : {};
    };
    const earlyQwen=early(model);
    const earlyCodex=early(codex);
    await q.then(data=>save(join(dir,'qualification.json'),data));
    const seats=await players;
    const [qualified,controlled]=await Promise.all([q,controlSaved]);
    const earlyQwenResult=await earlyQwen;
    const judgments=model&&controlled?.entry&&qualified.status==='pass' ?
      {...earlyQwenResult,...await judgeCampaign({model,game,card,out:dir,controlled,seats,itemIds:['learning']})} : {};
    if(generated) assert.equal(await artifactDigest(join(dir,'frozen-build')),digest,'Frozen OpenCode build changed');
    await reportResult(qualified,judgments,seats);
    if(cli['matched-opportunity']&&model&&qualified.status==='pass'){
      const leadIn=game.stages.map((_,i)=>{
        const {level,win}=fixtures(game,i);let state=initial(game,level);
        return win.map(action=>{const token=tokenFor(game,level,state,action);state=advance(game,level,state,action).state;return token;});
      });
      const matched=join(dir,'matched-opportunity');await mkdir(matched);
      const group=[];
      for(let k=0;k<count;k++){
        const seatId=`takeover-${String(k+1).padStart(2,'0')}`, seatDir=join(matched,seatId);
        await mkdir(seatDir);
        const row=await playSeat({browser,url,game,out:seatDir,model,seatId,batches,generated,leadIn,learning:false}).catch(e=>({seatId,opportunityReached:false,error:e.message}));
        assert(!row.firstClear,'Standardized entry cannot count as autonomous clear');
        await save(join(seatDir,'session.json'),row); group.push(row);
      }
      const alternate=scoreMatchedOpportunity({game,card,qualified,judgments},group);
      const fixed={...alternate,items:alternate.items.map(row=>['continuation','activity'].includes(row.id)?
        {...row,evidence:row.evidence.map(path=>path.replace(/^players\//,'matched-opportunity/'))}:row),artifactVersion:digest,evaluatorVersion};
      await save(join(dir,'score-matched-opportunity.json'),fixed);
      await save(join(dir,'report-matched-opportunity.md'),markdown({...fixed,cohort:{...fixed.cohort,wins:fixed.cohort.reached}})
        .replace('盲玩：','标准接手：').replace('自主全通','到达统一续玩机会'));
      results[i].matchedOpportunity={score:fixed.score,interval:fixed.interval,measured:fixed.measuredItems,eligible:fixed.cohort.eligible};
      console.log(`${id} standardized takeover ${fixed.measuredItems}/11 ${fixed.score??fixed.interval?.join('–')??'unscored'}`);
    }
    if(codex&&controlled?.entry&&qualified.status==='pass'){
      const secondary={...await earlyCodex,...await judgeCampaign({model:codex,game,card,out:dir,controlled,seats,itemIds:['learning']})};
      await save(join(dir,'judgments-codex-secondary.json'),secondary);
    }
    } finally {if(generated) await hosted?.close();}
  }
  await Promise.all(Array.from({length:Math.min(workers,ids.length)},async()=>{
    while(pending<ids.length){const i=pending++;try{await evaluate(i);}catch(e){results[i]={id:ids[i],error:e.message};console.error(ids[i],e.message);}}
  }));
  if(!generated) assert.equal(await artifactDigest(snapshot),artifactVersion,'Frozen reference changed during run');
  await save(join(out,'index.json'),{artifactVersion,evaluatorVersion,results});
  if(results.some(r=>r.error)) process.exitCode=1;
} finally {try{await browser?.close();}finally{await server?.close();}}
