import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {dirname,resolve} from 'node:path';

export const rescueMotionProtocol='native-cutoff-window-1';
// Four approach frames and two following cutoff, anchored on the actual event.
// The subsequent full period is corroboration in the log, NOT part of the clip.
export function cutoffWindow(e,index,t){
  assert.ok(index.id===e.id&&index.artifactVersion===e.artifactVersion&&t.label==='finish_rescue'&&t.clock==='controlled'&&
    t.navigations.length===1&&!t.pageErrors.length&&!t.resourceErrors.length&&t.result.verified);
  const attempt=t.result.attemptId,events=t.events.filter(x=>x.attemptId===attempt),off=events.find(x=>x.type==='emitter_changed'&&x.data.active===false);
  const blocked=events.find(x=>x.type==='shot_resolved'&&x.data.source==='emitter'&&x.data.hit==='cover'&&x.tick<off?.tick);
  assert.ok(blocked&&off.sequence===t.result.off&&t.inputs.some(k=>k.trusted&&k.attemptId===attempt&&k.type==='keydown'&&k.code==='KeyE'&&off.tick-k.tick>=0&&off.tick-k.tick<=1));
  const end=t.samples.find(s=>s.attemptId===attempt&&s.active===false&&s.tick>=off.tick+90);
  assert.ok(end&&!events.some(x=>x.tick>off.tick&&x.tick<=end.tick&&((x.type==='shot_resolved'&&x.data.source==='emitter')||(x.type==='emitter_changed'&&x.data.active))));
  const motion=t.frames.filter(f=>f.kind==='motion'&&f.caseId===t.label&&f.attemptId===attempt&&f.series==='normal-cutoff-and-following-period');
  const i=motion.findIndex(f=>f.tick>=off.tick);assert.ok(i>=4&&i+1<motion.length);
  const samples=motion.slice(i-4,i+2).map((f,j,clip)=>{
    const n=e.frames.findIndex(a=>a.file===f.file),bind=a=>a&&['tick','phase','sha256','attemptId','series','browserMs'].every(k=>a[k]===f[k]);
    const s=t.samples.find(s=>s.phase===f.phase&&s.attemptId===attempt&&s.tick===f.tick&&s.browserMs===f.browserMs);
    assert.ok(bind(e.frames[n])&&bind(index.frames.find(x=>x.file===f.file))&&s&&s.active===(j<4)&&s.timeOrigin===end.timeOrigin&&
      f.position?.length===3&&f.position.every((v,k)=>Number.isFinite(v)&&v===s.position[k])&&(!j||(f.tick>clip[j-1].tick&&f.tick-clip[j-1].tick<=6)));
    return {frame:'F'+String(n+1).padStart(3,'0'),tick:f.tick,position:f.position,sha256:f.sha256};
  });
  assert.ok(samples.slice(1,4).every((s,j)=>s.position.some((v,k)=>v!==samples[j].position[k]))&&
    t.inputs.some((k,i)=>k.trusted&&k.type==='keydown'&&/^Key[WASD]$/.test(k.code)&&k.attemptId===attempt&&k.tick<=samples[0].tick&&
      t.inputs[i+1]?.trusted&&t.inputs[i+1].attemptId===attempt&&t.inputs[i+1].code===k.code&&t.inputs[i+1].type==='keyup'&&t.inputs[i+1].tick>=samples[3].tick));
  return {samples,context:{说明:'下列事件和时刻来自同一尝试的原生日志；仅以连续附图判断可见动作，不把日志当作动画。',屏障挡脉冲刻:blocked.tick,关机刻:off.tick,关机后已核实无新脉冲至刻:end.tick}};
}
export async function rescueWitness(e){
  try{
    const index=JSON.parse(await readFile(e.routeTracePath));const path=resolve(dirname(e.routeTracePath),index.runs.find(x=>x.caseId==='finish_rescue').trace);
    assert.equal(dirname(path),dirname(e.routeTracePath));const w=cutoffWindow(e,index,JSON.parse(await readFile(path)));
    for(const s of w.samples)assert.equal(createHash('sha256').update(await readFile(e.frames[Number(s.frame.slice(1))-1].file)).digest('hex'),s.sha256);
    return {protocol:rescueMotionProtocol,...w};
  }catch(err){return {protocol:rescueMotionProtocol,samples:[],missing:err.message};}
}
