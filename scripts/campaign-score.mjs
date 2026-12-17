import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { p04Image } from './p04-model.mjs';

export const rubricItems = [
  ['appeal','第一眼吸引力',10,'只看独立从正常入口获得的第一张图。指出画面视觉焦点，不推断真人留存。'],
  ['coherence','构图与风格',10,'对照不同关卡或不同实际推进阶段的画面。看角色、对象、信息的层次和编码是否一致。'],
  ['feedback','动态质感',10,'评同一次尝试连续四帧中明确的回合动作及状态转移。回合制不因没有实时动画而扣分；也不能仅凭静态美术、回合数变化或像素变化给高分。'],
  ['decisions','选择与掌控感',16,'在相同状态比较两种真实执行的合法选择。合法布线输入可以引出发车后的规则拒绝；不要把冲突、超载等可验证后果当成未执行输入。既要识别可见线索，也要说明不同操作的不同后果。脚本实验不是玩家的选择偏好。'],
  ['pacing','节奏与挑战',12,'比较正常轨迹与偏离后恢复轨迹，只用游戏内回合、操作、阻碍与反馈，不计真实API或工具等待。指出证据中可利用或纯等待的阶段。'],
  ['learning','策略调整与进步',12,'基线、同入口自主调整、真实键盘复验三者必须齐全。从同一指标下检查是否更深或更省；不同入口、额外提示、过早放弃不算进步。'],
  ['stability','同会话运行',10],['repetition','标准通关重复',5],['recovery','偏离后恢复',5],
  ['continuation','主动续玩比例',5],['activity','续玩有效时长（回合代理）',5],
];

export function learningPacket(seats){
  const seat=seats.find(s=>s.learning?.startIdentical&&s.learning.reproduced&&s.learning.baselineInputs.length>=2);
  if(!seat)return null;
  const l=seat.learning;
  const endIndex=l.baselineInputs.at(-1).i;
  const end=seat.frames.find(f=>f.afterInput===endIndex && f.attempt===0);
  const first=seat.frames.find(f=>f.afterInput===0 && f.attempt===0);
  if(!first || !end)return null;
  const pre='players/'+seat.seatId+'/';
  return {refs:[pre+first.file,pre+end.file,pre+l.adjustmentFrame,...l.replayFrames.map(f=>pre+f)],
    facts:{baseline:l.baseline,adjustment:l.adjusted,replication:l.replication,startIdentical:true,reproduced:true,seat:seat.seatId}};
}

export async function judgeCampaign({model,game,card,out,controlled,seats,itemIds=rubricItems.slice(0,6).map(([id])=>id)}) {
  const m=controlled.motion,c=controlled.choices,p=controlled.pacing;
  const packets={
    appeal:{refs:[controlled.entry]},
    coherence:{refs:controlled.scenes},
    feedback:m&&{refs:m.files,facts:m.actions},
    decisions:c?.startIdentical&&c.distinctOutcome&&c.a.accepted&&c.b.accepted&&{refs:[c.beforeA,c.afterA,c.beforeB,c.afterB], facts:{a:c.a,b:c.b}},
    pacing:p?.recovered&&{refs:p.frames,facts:{normalInputs:p.normalInputs,deviationInputs:p.deviationInputs,
      normal:p.normal, deviation:p.deviation}},
    learning:learningPacket(seats),
  };
  const schema={type:'object',additionalProperties:false,required:['level','reason','frames'],properties:{
    level:{type:'integer',enum:[-1,0,1,2,3,4]},reason:{type:'string'},frames:{type:'array',items:{type:'string'}},
  }};
  const cases=rubricItems.slice(0,6).filter(([id])=>itemIds.includes(id)).map(async ([id,label,,rules])=>{
    const packet=packets[id];
    if(!packet?.refs?.length) return [id,{level:null,status:'unknown',reason:'缺少本项的合格证据。',files:[]}];
    try {
      const frameIds=packet.refs.map((_,i)=>`F${i+1}`);
      const digests=Object.fromEntries(await Promise.all(packet.refs.map(async file=>[file,createHash('sha256').update(await readFile(join(out,file))).digest('hex')])));
      const parts=[{type:'text',text:`游戏：${game.title}。规则：${game.rule}\n评审项目：${label}。${rules}\n0 档：${card.items[id][0]}\n2 档：${card.items[id][1]}\n4 档：${card.items[id][2]}\n1、3 为相邻锚点之间。证据不足必须给 -1，不要当成 0。逐项盲判，不推测未展示的动作。理由应引用关键画面和观察。${packet.facts?'\n轨迹证据：'+JSON.stringify(packet.facts):''}`}];
      for(const [i,file] of packet.refs.entries())parts.push({type:'text',text:frameIds[i]},await p04Image(join(out,file)));
      const receipt=await model({name:`campaign_judge_${id}`,system:'你是独立的游戏体验裁判。只评价指定项目与给定证据，不把脚本复现说成玩家自己学会。返回指定 JSON；证据明确支持最低档才给 0。',parts,
        schema,maxTokens:500,temperature:0});
      const {level,reason,frames}=receipt.content??{};
      if(!Number.isInteger(level)||level< -1||level>4||typeof reason!=='string'||!reason.trim()||!Array.isArray(frames)||frames.some(f=>!frameIds.includes(f))||
        (level>=0&&new Set(frames).size<(id==='appeal'?1:id==='feedback'?4:id==='learning'?3:2))) {
        return [id,{level:null,status:'unknown',reason:'裁判输出不符合证据引用约束。',receipt,files:packet.refs}];
      }
      return [id,{level:level<0?null:level,status:level<0?'unknown':'scored',reason,
        files:frames.map(f=>packet.refs[frameIds.indexOf(f)]),digests,receipt}];
    } catch(e){return [id,{level:null,status:'unknown',reason:e.message,files:packet.refs}];}
  });
  return Object.fromEntries(await Promise.all(cases));
}

const cap=(n,d)=>Math.min(1,n/d);
const version='pwb-campaign-experience-v0.1';
const rounded=x=>Math.round(x*100)/100;
export function scoreCampaign({game,card,qualified,judgments={},seats=[],minEligible=4,activityTarget=10}) {
  const gate=qualified?.status?.toUpperCase()??'UNKNOWN';
  const d=qualified?.durability;
  const wins=seats.filter(s=>s.firstClear).length;
  const eligible=seats.filter(s=>s.firstClear&&(s.continuation?.choice==='exit'||
    (s.continuation?.choice==='continue'&&s.continuation.restarted&&s.continuation.audited&&Number.isInteger(s.continuation.activeTurns))));
  const kept=eligible.filter(s=>s.continuation.choice==='continue'&&s.continuation.activeTurns>0);
  const activity=eligible.reduce((n,s)=>n+cap(s.continuation.activeTurns,activityTarget),0);
  const objective={
    stability:d?.status==='verified'&&d.samePage===true&&d.elapsedMs>=600000 ? [10,`${d.elapsedMs} ms；同页实钟、无导航。`] : [null,'没有完成同页 600 秒正式审计。'],
    repetition:d?.samePage&&Number.isInteger(d.normal)&&d.targetCycles>=10 ? [5*cap(d.normal,10),`${d.normal}/10 次完整战役。`] : [null,'没有正式的重复通关证据。'],
    recovery:d?.samePage&&Number.isInteger(d.primary)&&Number.isInteger(d.secondary)&&d.targetCycles>=10 ?
      [2.5*cap(d.primary,10)+2.5*cap(d.secondary,10),`两类恢复分别 ${d.primary}/10、${d.secondary}/10。`] : [null,'没有正式的两类偏离后完整通关证据。'],
    continuation:eligible.length>=minEligible ? [5*kept.length/eligible.length,`${kept.length}/${eligible.length} 有效选择实际续玩。`] :
      [null,`${eligible.length} 个有效选择；至少需要 ${minEligible} 个。`],
    activity:eligible.length>=minEligible ? [5*activity/eligible.length,`每席 ${activityTarget} 个有效回合封顶；有效退出计零。`] :
      [null,`${eligible.length} 个有效选择；至少需要 ${minEligible} 个。`],
  };
  const items=rubricItems.map(([id,label,max],i)=>{
    const j=judgments[id];
    const [n,reason]=i<6?[Number.isInteger(j?.level)&&j.level>=0&&j.level<=4? max*j.level/4:null,j?.reason??'缺少独立裁判证据。']:objective[id];
    return {id,label,max,level:i<6?(j?.level??null):null,points:gate==='PASS'&&n!==null?rounded(n):null,
      reason:gate==='PASS'?reason:'未通过功能资格，不授予体验分。',evidence:i<6?j?.files??[]:
        i<9?(qualified?.evidence?.trace?[qualified.evidence.trace]:[]):eligible.map(s=>`players/${s.seatId}/session.json`)};
  });
  const dimensions=[['visual','画面',0,3],['core','核心玩法',3,6],['long','长时体验',6,11]].map(([id,label,a,b])=>{
    const rows=items.slice(a,b);
    return {id,label,lower:rounded(rows.reduce((s,r)=>s+(r.points??0),0)),unmeasured:rows.filter(r=>r.points===null).reduce((s,r)=>s+r.max,0),max:rows.reduce((s,r)=>s+r.max,0)};
  });
  const lower=rounded(dimensions.reduce((s,d)=>s+d.lower,0)), unmeasured=dimensions.reduce((s,d)=>s+d.unmeasured,0);
  return {version,id:game.id,title:game.title,gate,qualificationTarget:card.gate,items,dimensions,
    ...(qualified?.reason||qualified?.issues?.length||qualified?.render?.issues?.length ? {qualificationIssues:[
      ...(qualified.reason?[qualified.reason]:[]),...(qualified.issues??[]).map(i=>i.message??i),...(qualified.render?.issues??[]).map(i=>i.message??i),
    ]} : {}),
    score:gate==='PASS'&&!unmeasured?lower:null,interval:gate==='PASS'?[lower,rounded(lower+unmeasured)]:null,
    measuredItems:items.filter(i=>i.points!==null).length,
    cohort:{planned:seats.length,wins,eligible:eligible.length,continued:kept.length,minEligible,activityTarget,
      activeTurns:eligible.map(s=>({id:s.seatId,choice:s.continuation.choice,turns:s.continuation.activeTurns}))}};
}

// An alternate estimand with the same weights: only the two post-ending items
// come from the common scripted opportunity. Never mix those seats into free play.
export function scoreMatchedOpportunity(args, seats) {
  const reported=scoreCampaign({...args,seats:seats.map(s=>({...s,firstClear:s.opportunityReached===true}))});
  const {wins:reached,...cohort}=reported.cohort;
  return {...reported,cohort:{...cohort,reached},continuationProtocol:'standardized_post_ending_takeover'};
}

export function markdown(report){
  const $=s=>String(s??'').replaceAll('|','\\|').replace(/\s+/g,' ').trim();
  const headline=report.score!==null?`${report.score}/100`:report.interval?`证据下界–上界 ${report.interval.join('–')}/100，未发布总分`:'未发布体验总分';
  return [`# ${report.id} ${report.title}`,'',`功能资格 **${report.gate}** · **${headline}**`,'',
    ...(report.qualificationIssues??[]).map(reason=>`- 资格记录：${$(reason)}`),
    `盲玩：${report.cohort.wins}/${report.cohort.planned} 自主全通，${report.cohort.eligible} 个有效续玩选择，${report.cohort.continued} 个实际继续。`,'',
    '| 评分项 | 分数 | 理由 | 证据 |','|---|---:|---|---|',
    ...report.items.map(r=>`| ${r.label} | ${r.points??'未测'} / ${r.max} | ${$(r.reason)} | ${r.evidence.map((f,i)=>`[${i+1}](${f})`).join(' ')} |`),'',
    '回放、同页耐久和模型自主试玩是不同证据。这里测量指定配置的模型，不代表真人。',''].join('\n');
}
