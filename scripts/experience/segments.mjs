// Evidence, not grades. Decision windows are bounded by two consecutive player frames;
// never splice an attempt, a missing picture, or a post-offer turn into a first play.
const move=k=>['w','a','s','d'].includes(k);
const dist=(x,y)=>Math.hypot(...x.map((v,i)=>v-y[i]));
const pos=s=>s.avatar.position.map(x=>+x.toFixed(2)).join(',');
const surf=s=>s.avatar.supportSurface??'无支撑';
const changed=(a,b)=>dist(a,b)>.001;
const matches=(f,s)=>f && f.attempt===s.attemptId && f.tick===s.tick && f.outcome===s.outcome;
function stage(id,s){
  if(s.outcome!=='none')return s.outcome;
  if(id==='P06')return s.emitter.active?'发射器启用':s.worker.rescued?'已救待撤离':'关机待救援';
  if(id==='P05')return `${surf(s)}：${s.traversedBranch??'未过门'}：${['lower','upper'].map(k=>+s.doors[k].passable)}：库存${s.inventory.blue},${s.inventory.amber}`;
  return `${id==='P01'?surf(s):'平面'}：A${+s.plates.A.active} B${+s.plates.B.active} 门${s.door.passable?'通':'闭'}`;
}
function eventSlice(es,b,z){return es.filter(e=>e.attemptId===b.attemptId&&e.tick>b.tick&&e.tick<=z.tick);}
function labels(id,a,events){
  const {before:b,after:z}=a, tags=[];
  if(b.attemptId!==z.attemptId)return ['原生重试'];
  if(b.outcome!=='none')return [];
  const es=eventSlice(events,b,z);
  if(id==='P01'||id==='P02'){
    if(changed(b.box.position,z.box.position))tags.push('摆箱');
    if(id==='P01'&&surf(b)!==surf(z))tags.push(`支撑变为${surf(z)}`);
    const plates={A:b.plates.A.active,B:b.plates.B.active};let unlocked=b.door.unlocked;
    for(const e of es){
      if(e.type==='door_state_changed'&&e.data.unlocked)unlocked=true;
      if(e.type!=='contact_changed'||!['A','B'].includes(e.data.objectId)||typeof e.data.active!=='boolean')continue;
      const both=plates.A&&plates.B;plates[e.data.objectId]=e.data.active;
      tags.push(e.data.objectId+(e.data.active?'实触':'释放'));
      if(!unlocked&&plates.A&&plates.B)tags.push('双板计时');
      if(!unlocked&&both&&!(plates.A&&plates.B))tags.push('计时中断');
    }
    for(const k of ['A','B'])if(b.plates[k].active!==z.plates[k].active)tags.push(k+(z.plates[k].active?'实触':'释放'));
    if(z.dualActiveSinceTick!=null&&!b.door.passable)tags.push('双板计时');
    if(b.dualActiveSinceTick!=null&&z.dualActiveSinceTick==null&&!z.door.unlocked)tags.push('计时中断');
    if(!b.door.passable&&z.door.passable)tags.push('门放行');
    if(id==='P02'&&es.some(e=>e.type==='contact_changed'&&e.data.objectId==='pit'&&e.data.active))tags.push('触及危险区');
  }else if(id==='P06'){
    for(const e of es)if(e.type==='shot_resolved'&&e.data.source==='emitter'){
      if(e.data.hit==='cover')tags.push('屏障挡脉冲');if(e.data.hit==='avatar')tags.push('脉冲击中');}
    if(b.emitter.active&&!z.emitter.active)tags.push('关机');
    const off=events.find(e=>e.attemptId===b.attemptId&&e.type==='emitter_changed'&&e.data.active===false);
    if(off&&!z.emitter.active&&b.tick<off.tick+90&&z.tick>=off.tick+90&&!events.some(e=>e.attemptId===b.attemptId&&e.tick>off.tick&&e.tick<=off.tick+90&&e.type==='shot_resolved'&&e.data.source==='emitter'))tags.push('关机后整周期无脉冲');
    if(!b.worker.rescued&&z.worker.rescued)tags.push('救出工人');
  }else{
    for(const [br,c] of [['lower','blue'],['upper','amber']]){
      if(!b.keys[c].collected&&z.keys[c].collected)tags.push(`取${c}钥匙`);
      if(!b.doors[br].passable&&z.doors[br].passable)tags.push(`开${br}门`);}
    if(z.traversedBranch&&!b.traversedBranch)tags.push(`穿${z.traversedBranch}门`);
    if(a.key==='e'&&!tags.length)tags.push('E未改变门钥状态');
  }
  if(z.outcome==='failure')tags.push('失败');if(z.outcome==='victory')tags.push('抵达出口');
  return [...new Set(tags)];
}

export function decisionWindows(t){
  if(t.error||t.kind!=='natural')return [];
  const acts=t.actions.filter(a=>a.phase==='first'), result=[];let i=0;
  for(const turn of t.turns.filter(q=>q.phase==='first')){
    if(turn.decision.stop)break;
    const start=i, k=t.frames.findIndex(f=>f.file===turn.file&&f.phase==='first');
    const slice=acts.slice(i,i+turn.decision.actions.length);i+=slice.length;
    if(!slice.length||!slice.every((a,j)=>a.key===turn.decision.actions[j].key))continue;
    const b=slice[0].before,z=slice.at(-1).after,f=t.frames[k+1];
    if(k<0||!matches(t.frames[k],b)||!matches(f,z)||!['first','end','milestone'].includes(f.phase))continue;
    const hazard=t.id==='P02'&&/坑|危险|hazard|pit/i.test(turn.decision.reason)&&b.outcome==='none';
    const parts=slice.map((a,j)=>({input:start+j,key:a.key,ms:a.ms,attempt:a.before.attemptId,endAttempt:a.after.attemptId,
      start:a.before.tick,end:a.after.tick,tags:labels(t.id,a,t.events),
      events:(a.before.attemptId===a.after.attemptId?eventSlice(t.events,a.before,a.after):t.events.filter(e=>e.attemptId===a.after.attemptId&&e.tick<=a.after.tick)).map(e=>({sequence:e.sequence,tick:e.tick,type:e.type,data:e.data}))}));
    const tags=[...new Set(parts.flatMap(p=>p.tags))];
    const wait=parts.filter(p=>p.key==='wait'&&p.attempt===p.endAttempt).reduce((n,p)=>n+p.end-p.start,0);
    result.push({run:t.run,attempt:b.attemptId,start:b.tick,end:z.tick,startFile:turn.file,file:f.file,begin:b,finish:z,
      stage:stage(t.id,b),afterStage:stage(t.id,z),tags,parts,hazard,wait,
      action:parts.map(p=>`${p.key} ${p.ms}ms`).join('，'),intent:hazard?turn.decision.reason:undefined});
  }
  return result;
}
function comparable(id,a,b){
  if(a.file===b.file||a.run===b.run&&a.attempt===b.attempt||a.stage!==b.stage||a.begin.outcome!=='none'||
     [a,b].some(x=>x.attempt!==x.finish.attemptId||x.end<=x.start)||dist(a.begin.avatar.position,b.begin.avatar.position)>1)return false;
  if(a.begin.box&&(dist(a.begin.box.position,b.begin.box.position)>.6||Math.abs(charge(a.begin)-charge(b.begin))>12))return false;
  if(id==='P06'&&a.begin.emitter.active){const d=Math.abs(a.start-b.start)%90;if(Math.min(d,90-d)>15)return false;}
  return true;
}
const charge=s=>s.dualActiveSinceTick==null?0:s.tick-s.dualActiveSinceTick;
const substantive=x=>x.tags.filter(t=>t!=='摆箱'&&t!=='双板计时');
export function selectWindows(id,windows,key,avoid=[]){
  let best=[],rank=-Infinity;
  for(const [i,a] of windows.entries())for(const b of windows.slice(i+1)){
    if(!comparable(id,a,b)||a.action===b.action)continue;
    const A=substantive(a),B=substantive(b),diff=[...A.filter(x=>!B.includes(x)),...B.filter(x=>!A.includes(x))];
    const progress=a.afterStage!==b.afterStage||diff.length>0;
    const feedback=progress||((a.tags.length||b.tags.length)&&a.wait!==b.wait);
    if(!(key==='choice'?progress:feedback))continue;
    // Fixed priorities: a consequential contrast, then a non-entry/previously attempted
    // stage. For pacing prefer an independent pair showing waiting vs active feedback.
    const points=Math.min(3,diff.length)*2+Number(a.start>6&&b.start>6)*4+
      (key==='pacing'?Number(a.wait!==b.wait)*4-avoid.filter(x=>x===a.file||x===b.file).length*8:0)
      -dist(a.begin.avatar.position,b.begin.avatar.position);
    if(points>rank){rank=points;best=[a,b];}
  }return best;
}
export function windowRecord(w,append){
  const timed=w.parts.map(p=>`${p.start}至${p.end}刻 ${p.key}：${p.tags.join('、')||'未见阶段切换'}`).join('；');
  return {source:'model',contextFrame:append(w.startFile,'before-'+w.run,w.start),frame:append(w.file,'segment-'+w.run,w.end),condition:`${w.stage}，位置(${pos(w.begin)})，尝试${w.attempt}第${w.start}刻`,
    action:w.action+(w.intent?'；操作前自述提到危险（不等同于实际避险成功）':''),outcome:`${timed}；末态${w.afterStage}，位置(${pos(w.finish)})`,durationTicks:w.end-w.start,
    witness:{run:w.run,attempt:w.attempt,firstInput:w.parts[0].input,lastInput:w.parts.at(-1).input,start:w.start,end:w.end}};
}

// Cumulative input ms is retained for audit; shorter attempts alone are not improvement.
export function strategyMetrics(id,acts,es){
  const tags=acts.flatMap(a=>labels(id,a,es)),count=k=>tags.filter(x=>x===k).length;
  const base={通关:+(acts.at(-1).after.outcome==='victory'),游戏输入毫秒:acts.reduce((n,a)=>n+a.ms,0),失败:count('失败'),重试:count('原生重试')};
  if(id==='P01'||id==='P02')return {...base,压到A:count('A实触'),踩到B:count('B实触'),中断双板:count('计时中断'),门放行:count('门放行'),
    ...(id==='P01'?{到达坡道:+acts.some(a=>surf(a.after)==='ramp'),到达上层:+acts.some(a=>surf(a.after)==='upper')}:{触坑:count('触及危险区')}),
    双板充能最高刻:Math.min(120,Math.max(0,...acts.map(a=>a.after.door.unlocked?120:charge(a.after))))};
  if(id==='P06')return {...base,挡脉冲的输入段:count('屏障挡脉冲'),中弹:count('脉冲击中'),关机:count('关机'),救援:count('救出工人')};
  // Endpoint path length is a lower bound, not exact distance. Positive z displacement
  // is retreat from the shared negative-z exit of this layout, not necessarily wasted.
  const travel=acts.filter(a=>move(a.key)&&a.before.attemptId===a.after.attemptId);
  return {...base,无门钥变化的E:count('E未改变门钥状态'),向入口方向位移:+travel.reduce((n,a)=>n+Math.max(0,a.after.avatar.position[2]-a.before.avatar.position[2]),0).toFixed(2),
    位移弦长合计:+travel.reduce((n,a)=>n+dist(a.before.avatar.position,a.after.avatar.position),0).toFixed(2)};
}

// First completed traversal per branch per natural session. Match native inventory,
// gate, branch and win in a single attempt. Optional unprompted exploration is allowed
// for choice, never substituted for a first-phase pacing or same-route learning trial.
export function routes(t){
  if(t.id!=='P05'||t.error||t.kind!=='natural')return [];
  const seen=new Set(),out=[];
  for(const win of t.events.filter(e=>e.type==='outcome_changed'&&e.data.outcome==='victory')){
    const steps=t.actions.filter(a=>['first','optional'].includes(a.phase)&&a.before.outcome==='none'&&a.before.attemptId===win.attemptId&&a.after.attemptId===win.attemptId&&a.before.tick<=win.tick);
    const b=steps[0]?.before,z=steps.at(-1)?.after,branch=z?.traversedBranch;
    if(!['upper','lower'].includes(branch)||seen.has(branch)||!b||b.inventory.amber||b.inventory.blue||dist(b.avatar.position,t.initial.avatar.position)>.01||z.outcome!=='victory'||z.tick!==win.tick)continue;
    const c=branch==='lower'?'blue':'amber', ev=t.events.filter(e=>e.attemptId===win.attemptId);
    const pick=ev.find(e=>e.type==='inventory_changed'&&e.data.color===c&&e.data.action==='pickup'),open=ev.find(e=>e.type==='door_state_changed'&&e.data.doorId===branch&&e.data.passable);
    const cross=steps.find(a=>a.after.traversedBranch===branch);
    if(!cross||!(pick?.sequence<open?.sequence&&open.sequence<win.sequence&&open.tick<=cross.after.tick))continue;
    // Prefer a route-specific gate image to two visually similar victory overlays.
    const f=t.frames.find(f=>f.attempt===win.attemptId&&f.tick>=open.tick&&f.tick<=win.tick);
    const context=t.frames.findLast(f=>f.attempt===win.attemptId&&f.tick<=pick.tick&&f.outcome==='none');
    const terminal=t.frames.find(f=>matches(f,z));if(!f||!context||!terminal)continue;
    const surfaces=[...new Set(steps.map(a=>surf(a.after)))], m=strategyMetrics('P05',steps,t.events);
    out.push({branch,run:t.run,attempt:win.attemptId,file:f.file,tick:f.tick,contextFile:context.file,contextTick:context.tick,terminalFile:terminal.file,terminalTick:win.tick,condition:'同一入口，空库存，路线未指定',
      action:`沿${surfaces.join('→')}移动，在${pick.tick}刻取得${c}钥匙，按 E 在${open.tick}刻开${branch}门`,
      outcome:`截至${cross.after.tick}刻已穿${branch}门，${win.tick}刻出口胜利；无门钥变化的 E ${m.无门钥变化的E} 次，位移弦长合计${m.位移弦长合计}。附图在${f.tick}刻。`,durationTicks:win.tick-b.tick});seen.add(branch);
  }return out;
}
