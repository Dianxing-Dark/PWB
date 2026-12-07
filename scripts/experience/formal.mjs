// Settle the 44 registered items on frozen inputs. Reports are immutable snapshots;
// successful calls survive a provider outage and can be reused only for the exact request.
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFile,writeFile,mkdir,link,unlink,open} from 'node:fs/promises';
import {resolve,dirname,join,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {judgePacket} from './judge.mjs';
import {stimuli,verdict,validateCalibration} from './calibrate-choice.mjs';
import {main as score} from './score.mjs';
import {createP04Model} from '../p04-model.mjs';

const model='qwen4-max';
const load=async f=>JSON.parse(await readFile(f,'utf8'));
const optional=async f=>{try{return await load(f);}catch(e){if(e.code!=='ENOENT')throw e;return null;}};
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
async function publish(file,value){
  const temp=file+'.'+randomUUID()+'.tmp';
  try{await writeFile(temp,JSON.stringify(value,null,2)+'\n',{flag:'wx'});await link(temp,file);}finally{await unlink(temp).catch(()=>{});}
}
export function receiptClient(dir,scope,send,stats,prior){
  return async request=>{
    const fingerprint=hash([model,scope,request]),file=join(dir,fingerprint+'.json');
    const prev=await optional(file);
    if(prev){assert.ok(prev.scope===scope&&prev.fingerprint===fingerprint&&prev.sha256===hash(prev.answer)&&prev.answer.requestId,'invalid cached receipt');stats.reused++;return prev.answer;}
    if(prior){
      const oldHash=hash([model,prior.scope,request]),old=await optional(join(prior.dir,oldHash+'.json'));
      if(old){assert.ok(old.scope===prior.scope&&old.fingerprint===oldHash&&old.sha256===hash(old.answer)&&prior.ids.includes(old.answer.requestId),'unbound prior receipt');
        await publish(file,{scope,fingerprint,sha256:old.sha256,answer:old.answer,priorFingerprint:oldHash});stats.reused++;return old.answer;}
      assert.ok(prior.allowNew===request.name,'non-target request changed; refusing to redraw');
    }
    const answer=await send(request);assert.ok(typeof answer.requestId==='string'&&answer.requestId.trim(),'provider returned no request ID');
    await publish(file,{scope,fingerprint,answer,sha256:hash(answer)});stats.fresh++;return answer;
  };
}
const folders={P01:'plates/P01',P02:'plates/P02',P05:'keys',P06:'rescue'};
const meaning={measured:'已计分','awaiting-judge':'待独立裁判','provider-error':'裁判调用中断','no-evidence':'缺少合格证据','judge-abstained':'裁判认为证据不足',
  'invalid-judgment':'裁判输出未通过核验','calibration':'校准未通过或未完成','sample-threshold':'有效续玩样本不足',
  'no-milestone':'无人到达续玩选择点','no-replay':'当前构建不支持同页重开','soak-audit':'稳定性轨迹未核实','cohort-audit':'试玩样本未核实','no-choice':'续玩资格待核实'};
export function reasonFor(row,data,ready,judge,unavailable){
  if(row.fraction!=null)return 'measured';
  if(row.scorer==='multimodal-judge'){
    if(!ready?.ready)return 'no-evidence';
    if(!judge)return unavailable;
    if(row.id==='decisions-control'&&/calibration/i.test(row.note))return 'calibration';
    if(judge.requests?.some(r=>r.item===row.id&&r.validationFailure)||judge.items?.find(r=>r.id===row.id)?.level!==null)return 'invalid-judgment';
    return 'judge-abstained';
  }
  if(row.scorer==='script')return data.soak.ok&&data.soak.structural?'no-replay':'soak-audit';
  const ss=data.cohort.samples;
  if(!data.cohort.complete||ss.every(s=>s.error))return 'cohort-audit';
  if(ss.some(s=>s.capability==='unsupported'))return ss.some(s=>s.offered)?'no-choice':'no-replay';
  if(!ss.some(s=>s.won))return ss.some(s=>s.error)?'cohort-audit':'no-milestone';
  if(!ss.some(s=>s.eligible))return 'no-choice';
  return 'sample-threshold';
}
const round=n=>Number(n.toFixed(3));
const formatRow=r=>r.points==null?`— · ${meaning[r.status]}${r.lower>0?`（已证实下界 ${r.lower}）`:''}`:`${r.points} / ${r.weight}`;

export async function formal(src,inputs,out,motionFollowupFrom){
  [src,inputs,out]=[src,inputs,out].map(p=>resolve(p));
  const lockPath=join(inputs,'.formal.lock');const lock=await open(lockPath,'wx');
  try{
    await mkdir(out);const cache=join(inputs,'item-receipts');await mkdir(cache,{recursive:true});
    const stats={fresh:0,reused:0},failures=[],games=[],date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    let client,providerError;
    const send=async req=>{
      if(providerError)throw providerError;
      try{client??=createP04Model(model);return await client(req);}catch(e){providerError=e;throw e;}
    };
    const audit=await load(join(inputs,'audit.json'));assert.equal(audit.protocol,'playthrough-core-2');
    let calibrationStatus='pending';
    for(const [id,folder] of Object.entries(folders)){
      const pp=join(inputs,`${id}-packet.json`),jp=join(inputs,`${id}.json`),packet=await load(pp),fingerprint=hash(packet);
      assert.ok(packet.id===id&&packet.coreProtocol===audit.protocol);
      if(id==='P01'||id==='P02')assert.equal(packet.motionWitness?.protocol,'native-gate-crossing-1','rebuild formal inputs with verify-core.mjs');
      const preflight=await judgePacket(packet,{preflightOnly:true});
      let oldDigest,oldJudge,oldCalibration;
      if(motionFollowupFrom){
        const old=await load(join(motionFollowupFrom,`${id}-packet.json`));oldDigest=hash(old);oldJudge=await load(join(motionFollowupFrom,`${id}.json`));
        assert.ok(oldJudge.packetDigest===oldDigest&&oldJudge.id===id&&oldJudge.model===model&&old.artifactVersion===packet.artifactVersion);
        if(id==='P06'){
          assert.ok(!old.motionWitness&&packet.motionWitness?.protocol==='native-cutoff-window-1'&&oldJudge.items.find(x=>x.id==='motion-quality')?.level===null);
          const {motionWitness,...rest}=packet;assert.deepEqual(rest,old);
        }else assert.equal(oldDigest,fingerprint,'non-target packet changed');
        if(id==='P05'){oldCalibration=await load(join(motionFollowupFrom,'P05-calibrated.json'));validateCalibration(oldCalibration,old,model);}
      }
      const clientFor=kind=>receiptClient(cache,`${id}:${fingerprint}:${kind}`,send,stats,motionFollowupFrom&&{
        dir:join(motionFollowupFrom,'item-receipts'),scope:`${id}:${oldDigest}:${kind}`,allowNew:id==='P06'&&kind==='grading'?'motion_quality':null,
        ids:kind==='grading'?oldJudge.requests.map(r=>r.requestId):[oldCalibration.grades[Number(kind.split(':')[1])].requestId]});
      if(id==='P05'){
        const file=join(inputs,'P05-calibrated.json');let c=await optional(file);
        if(!c){const cases=stimuli(packet),grades=[];
          try{for(const [i,k] of cases.entries()){
            const r=await judgePacket(k.packet,{isolateInvalidGrades:true,callModel:clientFor(`calibration:${i}`)});
            const g=r.items.find(q=>q.id==='decisions-control'),receipt=r.requests[0];grades.push({...g,requestId:receipt?.requestId,validationFailure:receipt?.validationFailure,model:r.model});
          }
          c={id,artifactVersion:packet.artifactVersion,coreProtocol:packet.coreProtocol,kind:'calibration-not-score',packetDigest:fingerprint,cases,grades,result:verdict(grades)};await publish(file,c);
          }catch(e){if(e!==providerError)throw e;failures.push({id,stage:'calibration',message:e.message});}
        }
        if(c){assert.equal(c.packetDigest,fingerprint);calibrationStatus=verdict(c.grades);if(calibrationStatus==='pass')validateCalibration(c,packet,model);}
      }
      let judge=await optional(jp),pending;
      if(!judge)try{
        judge=await judgePacket(packet,{isolateInvalidGrades:true,callModel:clientFor('grading')});await publish(jp,judge);
      }catch(e){if(e!==providerError)throw e;pending=e.message;failures.push({id,stage:'grading',message:pending});}
      if(judge)assert.ok(judge.packetDigest===fingerprint&&judge.model===model&&judge.id===id,'refusing a foreign judge report');
      const d=await score([join(src,folder,'evidence.json'),join(src,'model',id),jp,join(out,`${id}.md`)],{pendingJudge:pending?{packetPath:pp,reason:pending}:null});
      const ss=d.cohort.samples,won=ss.filter(s=>s.won).length,eligible=ss.filter(s=>s.eligible).length;
      const items=d.rows.map(r=>({id:r.id,name:r.name,weight:r.weight,status:reasonFor(r,d,preflight.items.find(i=>i.id===r.id),judge,
        pending?.includes('Set DASHSCOPE_API_KEY')?'awaiting-judge':'provider-error'),points:r.fraction==null?null:round(r.weight*r.fraction),
        lower:round(r.weight*(r.fraction??r.floor??0)),upper:round(r.weight*(r.fraction??1)),reason:r.note}));
      games.push({id,artifactVersion:packet.artifactVersion,packetDigest:fingerprint,gate:d.qual.status,starts:d.cohort.independent,won,eligible,
        measured:items.filter(r=>r.status==='measured').length,coveredWeight:d.total.weight,earned:round(d.total.earned),bounds:[round(d.total.lower),round(d.total.upper)],
        score:d.qual.status==='PASS'&&won&&d.cohort.complete&&d.total.full?round(d.total.earned):null,preflight:preflight.items,
        motionWitness:packet.motionWitness,items});
    }
    const summary={date,protocol:audit.protocol,kind:'formal-frozen-cohort',model,providerCalls:stats,failures,calibrationStatus,games,...(motionFollowupFrom&&{followup:{priorInputs:relative(out,motionFollowupFrom),target:'P06:motion-quality'}})};
    await publish(join(out,'summary.json'),summary);
    const lines=['# 四款完整游戏：正式评测快照','',`${date}（上海日期）。核验原冻结版本、真实试玩与十分钟同页轨迹；没有重跑或扩充玩家样本。下表不借用旧裁判分数。`,
      '',`独立裁判：${model}；本次新增回执 ${stats.fresh}，本次复用逐项回执 ${stats.reused}。P05 分档校准：${calibrationStatus}。`,
      ...(motionFollowupFrom?['仅补评 P06 动态：按原生关机事件定位前四帧、后两帧；只补一次，即使弃评也保留。其余评分及校准必须命中首轮完全相同的请求与回执，不重新抽分。']:[]),
      '', '| 游戏 | 功能门槛 | 首通 / 开局 | 有效续玩选择 | 已测项 / 11 | 已得分 / 已测权重 | 百分制总分 |','|---|---|---:|---:|---:|---:|---|',
      ...games.map(g=>`| [${g.id}](${g.id}.md) | ${g.gate} | ${g.won}/${g.starts} | ${g.eligible} | ${g.measured} | ${g.earned} / ${g.coveredWeight} | ${g.score??'不发布'} |`),
      '', '## 逐项得分与缺口','', '| 分项 | P01 | P02 | P05 | P06 |','|---|---|---|---|---|',
      ...games[0].items.map((r,i)=>`| ${r.name}（${r.weight}） | ${games.map(g=>formatRow(g.items[i])).join(' | ')} |`),
      '', '未知不是零分，不按已测权重折算百分制。结构受限的项目仍保留原权重；稳定性下界不混入已得分。P06 为仓库参考版。',
      '', '## 后续取证','',
      '- P01 / P02：先区分未到选择点和实际退出。要提高续玩估计的样本量，预先登记独立新批次，完整报告所有开局；不只补成功者，不用脚本顶替玩家。',
      '- P05：选择项须通过同一证据包、同一裁判的完整路线 vs 仅终态、正反顺序四次校准；校准结果不当作体验分。',
      '- P06：冻结版实测不支持胜利后同页重开。重复通关、重复恢复和自愿续玩不能通过刷新页面补齐；支持重开的新版本应另列，不回填旧版。',
      '',`[冻结输入及逐项回执目录](${relative(out,inputs)}/) · [机器可读的 44 项结果](summary.json)`,
      ...(failures.length?['',`裁判阻塞：${failures[0].message}。在同一输入目录重试，输出指定新目录；先前成功的请求按完整输入摘要复用。`]:[])];
    await writeFile(join(out,'README.md'),lines.join('\n')+'\n',{flag:'wx'});
    return summary;
  }finally{await lock.close();await unlink(lockPath);}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const args=process.argv.slice(2);assert.ok(args.length===3||(args.length===5&&args[3]==='--followup-p06-motion'),'formal.mjs EVIDENCE-ROOT FROZEN-PACKET-DIR NEW-REPORT-DIR [--followup-p06-motion PREVIOUS-INPUTS]');
  const r=await formal(...args.slice(0,3),args[4]);console.log(r.games.map(g=>`${g.id}: ${g.measured}/11, eligible ${g.eligible}, total ${g.score??'withheld'}`).join('\n'));
  if(r.failures.length){console.error(r.failures[0].message);process.exitCode=2;}
}
