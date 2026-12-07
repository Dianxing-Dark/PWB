// From PWB: node scripts/experience/standardized.mjs preflight | run | audit
import assert from 'node:assert/strict';
import {access,mkdir,readFile,rename,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {createP04Model} from '../p04-model.mjs';
import {serveReference} from '../server.mjs';
import {base,root,ids,model,protocol,browser,load,save,plan,sha,hash} from './standardized-demo.mjs';
import {makeProof,verifyProof} from './standardized-proof.mjs';
import {rules,player} from './standardized-player.mjs';
import {auditTrace,summarize} from './standardized-audit.mjs';
const slots=Array.from({length:rules.starts},(_,i)=>`start-${i+1}`);
const exists=async f=>{try{await access(f);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}};
async function derived(file,data){const temp=file+'.'+randomUUID()+'.tmp';await writeFile(temp,data,{flag:'wx'});await rename(temp,file);}

async function frozen(){
  const plans=await Promise.all(ids.map(plan)),proofs=await Promise.all(plans.map(verifyProof));
  // The exact player protocol (including prompt projection and reducer) is immutable once play starts.
  const files=['scripts/experience/standardized.mjs',...['demo','proof','player','audit'].map(k=>`scripts/experience/standardized-${k}.mjs`),
    'scripts/p04-model.mjs','scripts/experience/restart.mjs'];
  const hashes=Object.fromEntries(await Promise.all(files.map(async f=>[f,sha(await readFile(join(root,f)))])));
  const registration=(await readFile(join(root,'experiments/agent-cohort-001/preregistration.md'),'utf8')).split('\n').find(l=>l.startsWith('- **标准体验组'));assert(registration);
  const manifest={protocol,model,rules,slots,registration,hashes,games:plans.map((p,i)=>({id:p.id,artifactVersion:p.artifactVersion,sourceRun:p.sourceRun,planHash:hash(p),proofHash:hash(proofs[i])}))};
  return {plans,proofs,manifest};
}
async function run(){
  const {plans,proofs,manifest}=await frozen(),mp=join(base,'manifest.json');if(await exists(mp))assert.deepEqual(await load(mp),manifest,'frozen manifest changed');
  const call=createP04Model(model);delete process.env.DASHSCOPE_API_KEY;
  if(!await exists(mp))await save(mp,manifest);
  const b=await browser();try{
    for(const [j,p] of plans.entries()){
      const proof=proofs[j];assert.equal(b.version(),proof.browser,'browser changed since preflight');const dir=join(base,'players',p.id);await mkdir(dir,{recursive:true});
      const server=await serveReference(0,p.gameDir);try{
        for(const slot of slots){const path=join(dir,slot);
          try{await mkdir(path);}catch(e){if(e.code!=='EEXIST')throw e;console.log('not redrawn:',p.id,slot);continue;}
          await save(join(path,'reservation.json'),{protocol,id:p.id,slot,manifestHash:hash(manifest),startedAt:new Date().toISOString()});
          const t=await player(b,server,p,path,slot,call,hash(proof),t=>save(join(path,'trace.json'),t));
          if(!t.error){try{const row=await auditTrace(path,t,p,proof,slot);await save(join(path,'verified.json'),{traceHash:hash(t),...row});console.log(p.id,slot,row.choice,row.end,Math.round(row.observedMs)+' ms');}
            catch(e){console.error(p.id,slot,'excluded on audit:',e.message);await save(join(path,'audit-error.json'),{error:e.message});}}
          else{console.error(p.id,slot,'excluded:',t.error);if(/DashScope rejected|fetch failed|timed?\s*out|TimeoutError/i.test(t.error))throw Error('Provider/transport interruption. Reserved slots are never redrawn. Re-run the same command for remaining slots.');}
        }
      }finally{await server.close();}
    }
  }finally{await b.close();await report();}
}

export async function report(){
  const {plans,proofs,manifest}=await frozen(),mp=join(base,'manifest.json'),live=await exists(mp);if(live)assert.deepEqual(await load(mp),manifest);
  const all=[];const identities=new Map();
  for(const [j,p] of plans.entries())for(const slot of slots){
    const prefix=`players/${p.id}/${slot}`,dir=join(base,prefix);let row={id:p.id,slot,started:false,finished:false,eligible:false,activeMs:null,exclusion:'not started'};
    if(await exists(dir)){assert(live,'player directory without frozen manifest');row.reserved=true;row.exclusion='reserved but missing final trace (interrupted); not redrawn';
      if(await exists(join(dir,'trace.json'))){row.finished=true;row.trace=prefix+'/trace.json';try{
        const res=await load(join(dir,'reservation.json'));assert(res.protocol===protocol&&res.id===p.id&&res.slot===slot&&res.manifestHash===hash(manifest));
        const t=await load(join(dir,'trace.json'));
        row.started=!!t.doc&&t.doc!==proofs[j].doc&&t.navigations?.length===1&&t.entry?.attemptId===0&&t.entry?.outcome==='none';
        for(const k of new Set([t.doc&&'doc:'+t.doc,t.offer?.receipt?.requestId,...(t.turns??[]).map(u=>u.receipt?.requestId)].filter(Boolean))){if(!identities.has(k))identities.set(k,[]);identities.get(k).push(row);}
        if(await exists(join(dir,'verified.json')))assert.equal((await load(join(dir,'verified.json'))).traceHash,hash(t),'trace changed since recording');
        if(t.error)throw Error(t.error);Object.assign(row,await auditTrace(dir,t,p,proofs[j],slot));
      }catch(e){row.exclusion=String(e.message);}}
    }all.push(row);
  }
  for(const [k,rows] of identities)if(rows.length>1)for(const r of rows)Object.assign(r,{...(k.startsWith('doc:')&&{started:false}),eligible:false,continued:false,activeMs:null,exclusion:'reused document or model receipt'});
  const games=plans.map((p,i)=>{const samples=all.filter(r=>r.id===p.id);return {id:p.id,artifactVersion:p.artifactVersion,sourceRun:p.sourceRun,gate:p.gatePath,
    proof:`preflight/${p.id}/proof.json`,proofHash:hash(proofs[i]),...summarize(samples),samples};});
  const summary={protocol,model,kind:'supplement-only-not-natural-first-clear',rules,manifestHash:live?hash(manifest):null,games};
  const lines=['# 受控示范后接手：独立补充终点','', '不同于冷启动自然首通后的留存；此表不含冷启动分数，也不改动或回填原 36 项。示范、重开、等待、推理时间均非有效续玩。',
    '', '| 游戏 | 示范来源 | 已开局 / 登记 | 有效选择 | 选择接手 / 实际续玩 | 接手后实际续玩（5 分） | 接手后有效时长（5 分） |',
    '|---|---|---:|---:|---:|---:|---:|',...games.map(g=>`| [${g.id}](${g.proof}) | ${g.sourceRun} | ${g.started}/6 | ${g.valid} | ${g.chosenContinue} / ${g.continued} | ${g.items[0].points?.toFixed(3)??'UNKNOWN'} | ${g.items[1].points?.toFixed(3)??'UNKNOWN'} |`),
    '', '① 5 × 实际有效续玩人数 / 有效选择人数。② 5 × Σ min(有效毫秒, 10000) / (10000 × 有效选择人数)。退出计零；只选择接手不构成有效操作。六个登记位置均完成取证（含记录明确的技术失败）且至少四个有效选择才出分。',
    '', '| 样本 | 选择 | 实测有效毫秒 | 计入分母 | 状态 / 排除原因 |','|---|---|---:|---|---|',...all.map(r=>`| ${r.trace?`[${r.id}/${r.slot}](${r.trace})`:`${r.id}/${r.slot}`} | ${r.choice??'—'} | ${r.observedMs?.toFixed(1)??'—'} | ${r.eligible?'是':'否'} | ${String(r.exclusion??r.end).replace(/[\r\n|]/g,' ').slice(0,240)} |`),
    '', '[机器可读分子、分母、逐样本计时区间](report.json)。仅在 `players/` 记入模型样本；`preflight/` 的 R/D 探针仅用于证明原生能力。'];
  await derived(join(base,'report.json'),JSON.stringify(summary,null,2)+'\n');await derived(join(base,'report.md'),lines.join('\n')+'\n');return summary;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [cmd,...rest]=process.argv.slice(2);assert(!rest.length&&['preflight','run','audit'].includes(cmd),'standardized.mjs preflight|run|audit');
  if(cmd==='run')await run();else{if(cmd==='preflight')for(const id of ids)await makeProof(id);const r=await report();console.table(r.games.map(({id,registered,started,valid,status})=>({id,registered,started,valid,status})));}
}
