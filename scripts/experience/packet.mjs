// Assemble adjudication input from real, frozen evidence. Does not call a model.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {isDeepStrictEqual as equal} from 'node:util';
import {auditSoak,behavior as auditBehavior} from './score.mjs';
import {decisionWindows,selectWindows,windowRecord,routes,strategyMetrics} from './segments.mjs';
import {plateWitness} from './plate-motion.mjs';
import {rescueWitness} from './rescue-motion.mjs';
const [ev,behavior,out,supplement]=process.argv.slice(2);assert.ok(ev&&behavior&&out,'packet.mjs EVIDENCE BEHAVIOR NEW-PACKET [STRATEGY-SUPPLEMENT-DIR]');
const load=async p=>JSON.parse(await readFile(p));const packet=await load(ev);const index=await load(join(behavior,'index.json'));
assert.equal(packet.id,index.id);assert.equal(packet.artifactVersion,index.artifactVersion);
const {id,artifactVersion}=packet;const all=await Promise.all(index.starts.map(x=>load(join(behavior,x.run,'trace.json'))));
const frames=packet.frames.map(f=>({...f,series:f.series?`${f.caseId??''}:${f.attemptId??''}:${f.series}`:undefined}));
const pos=s=>s.avatar.position.map(x=>Math.round(x*10)/10).join(',');
function milestone(s){return id==='P05'?`下蓝钥匙${+s.keys.blue.collected}上琥珀钥匙${+s.keys.amber.collected} 已穿分支${s.traversedBranch??'无'} 下门${s.doors.lower.passable?'通':'闭'} 上门${s.doors.upper.passable?'通':'闭'}`:id==='P06'?`发射器${s.emitter.active?'启用':'关闭'} 工人${s.worker.rescued?'已救':'未救'}`:`压板A${+s.plates.A.active} B${+s.plates.B.active} 门${s.door.passable?'通':'闭'}`;}
function describe(s){return `位置(${pos(s)})，${milestone(s)}，终态${s.outcome}`;}
const append=(file,phase,tick)=>{frames.push({file:resolve(file),kind:'contrast',phase,tick});return 'F'+String(frames.length).padStart(3,'0');};
const contract=await load(new URL(`../../pilot/builder/${id}.json`,import.meta.url));
const cohort=await auditBehavior(packet,resolve(behavior),contract,await auditSoak(packet,dirname(resolve(ev))));
assert.ok(cohort.complete,'Incomplete or duplicated independent-start registry');
const eligible=all.filter(r=>cohort.samples.some(s=>s.run===r.run&&!s.error));
const windows=eligible.flatMap(decisionWindows);
packet.coreProtocol='playthrough-core-2';
if(id==='P02')packet.intentProjection='hazard-mentioned-1'; // original free text stays in the native trace, not in the blinded request
if(['P01','P02'].includes(id))packet.motionWitness=await plateWitness(packet);
if(id==='P06')packet.motionWitness=await rescueWitness(packet);
packet.segmentAudit={starts:cohort.independent,firstWins:cohort.samples.filter(s=>s.won).length,
  eligibleOffers:cohort.samples.filter(s=>s.eligible).length,excluded:cohort.samples.filter(s=>s.error).map(({run,error})=>({run,error})),
  windows:windows.map(({begin,finish,...w})=>({...w,endAttempt:finish.attemptId})),routes:eligible.flatMap(routes)};
const choice=selectWindows(id,windows,'choice');
const routePair=eligible.map(routes).find(group=>group.length===2)??[];
packet.pairEvidence={source:'model',choice:id==='P05'?routePair.map(({file,tick,contextFile,contextTick,...r})=>({...r,contextFrame:append(contextFile,'approach-'+r.branch,contextTick),frame:append(file,'route-'+r.branch,tick),source:'model'})):choice.map(w=>windowRecord(w,append)),
  pacing:selectWindows(id,windows,'pacing',(id==='P05'?routePair:choice).map(w=>w.file)).map(w=>windowRecord(w,append))};
const sroot=supplement??behavior;const src=supplement?await load((await load(join(sroot,'strategy-index.json'))).baselinePath):all[0];const adj=await load(join(sroot,'strategy','trace.json')).catch(()=>null),rep=await load(join(sroot,'replay','trace.json')).catch(()=>null);
if(adj&&rep&&!src.error&&!adj.error&&!rep.error){const defs=[['baseline',src,src.kind==='baseline'?'baseline':'first','model'],['adjusted',adj,'adjusted','model'],['repeated',rep,'replay','replay']];
  let valid=true;const info={};const clickpath=[];
  for(const [label,r,phase,source] of defs){assert.equal(r.artifactVersion,artifactVersion);const acts=r.actions.filter(a=>a.phase===phase),last=acts.at(-1)?.after;
    const f=phase==='first'&&r.reached?r.frames.find(f=>f.phase==='milestone'):r.frames.at(-1);if(!f||!last){valid=false;continue;}
    valid&&=r.id===id&&f.tick===last.tick&&f.attempt===last.attemptId&&f.outcome===last.outcome&&equal({...r.initial,tick:0},{...src.initial,tick:0});
    clickpath.push(acts.map(a=>[a.key,a.ms]));let elapsed=0;
    info[label]={source,frame:append(f.file,label,f.tick),startCondition:'同一冻结游戏默认入口',metrics:strategyMetrics(id,acts,r.events),trace:acts.map(a=>{const tick=Math.round(elapsed*0.06);elapsed+=a.ms;return {tick,action:a.key,durationMs:a.ms,outcome:describe(a.after)};})};}
  valid&&=JSON.stringify(clickpath[1])===JSON.stringify(clickpath[2])&&JSON.stringify(clickpath[0])!==JSON.stringify(clickpath[1]);
  if(id==='P05'){const branch=r=>r?.traversedBranch;valid&&=Boolean(branch(src.firstWin)&&branch(src.firstWin)===branch(adj.final)&&branch(adj.final)===branch(rep.final));}
  valid&&=cohort.comparisons.some(c=>['baseline','adjusted','repeated'].every((role,i)=>frames[Number(info[role]?.frame.slice(1))-1]?.file===c.images[i]));
  packet.strategy={...info,validComparison:valid,detail:`真实独立入口；${supplement?'独立的补充对照，不增加自然试玩样本':'预先指定的首个自然开局作基线'}，另一次会话由模型自行调整，从新页面重放其输入；时刻为累计输入时长换算的相对刻数。不要把重放等同于独立学习者，也不要把缩短放弃时间当作进步。`};}
packet.frames=frames;await writeFile(out,JSON.stringify(packet,null,2)+'\n',{flag:'wx'});
