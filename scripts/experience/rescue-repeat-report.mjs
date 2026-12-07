// snapshot => visual evidence now, explicitly unscored soak until finalize. verify => read only.
import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile,rename} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {dirname,join,resolve,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {digest} from '../browser-evaluation.mjs';
import {serveReference} from '../server.mjs';
import {browser,session,journey,verifyGate,save} from './rescue.mjs';
import {out,read,soakProtocol} from './rescue-repeat.mjs';
import {checkBuild,replayNative,verifyRepeatTrace,auditRepeatSoak,stabilityPoints} from './rescue-repeat-audit.mjs';
import {rescueWitness} from './rescue-motion.mjs';
import {restartProtocol,restartStatus} from './restart.mjs';

const self=fileURLToPath(import.meta.url),sha=async p=>digest(await readFile(p)),pos=s=>({...s,avatar:{position:s.position}});
const postPath=join(out,'postwin-gate/report.json'),evPath=join(out,'evidence.json');
export async function postwinGate(){
  const cfg=await read(join(out,'config.json'));await verifyGate(cfg.gatePath,cfg.gameDir);
  if(existsSync(postPath))return postPath;const folder=dirname(postPath);await mkdir(folder,{recursive:true});const server=await serveReference(0,cfg.gameDir);let b;
  try{b=await browser();const t=await session(b,server,false,'postwin-capability');const entry=await t.sample('normal-entry');const frames=[];
    const shot=async tag=>{const s=await t.sample(tag);const file=join(folder,tag+'.png'),bytes=await t.page.screenshot({path:file});const y=await t.sample();assert.deepEqual([s.attemptId,s.tick,s.browserMs],[y.attemptId,y.tick,y.browserMs]);frames.push({file,sha256:digest(bytes),tag,attemptId:s.attemptId,tick:s.tick,position:s.position});return pos(s);};
    await journey(t);const before=await shot('victory');await t.press('r','native-R');const after=await shot('same-page-restarted');await t.walk(0,-2.1,'native-D');const moved=await shot('control-restored');
    const trace=join(folder,'trace.json');t.record.artifactVersion=cfg.artifactVersion;await save(trace,t.record);
    const p={id:'P06',artifactVersion:cfg.artifactVersion,gatePath:cfg.gatePath,protocol:restartProtocol,key:'r',before,after,moved,origin:entry.timeOrigin,endOrigin:moved.timeOrigin,
      navigations:t.record.navigations.length-1,inputs:t.record.inputs.filter(k=>k.type==='keydown').map(k=>({...k,attempt:k.attemptId})),events:t.record.events,frames,trace};
    assert.equal(restartStatus(p,cfg),'supported');await save(postPath,p);return postPath;
  }finally{await b?.close();await server.close();}
}
async function visualAudit(e,make){
  const idx=await read(e.routeTracePath);assert.equal(e.id,idx.id);assert.equal(e.artifactVersion,idx.artifactVersion);assert.deepEqual(e.frames,idx.frames);
  const cases=['finish_rescue','retry_rescue','locked_exit_without_worker','rescue_while_armed'];assert.deepEqual(idx.runs.map(r=>r.caseId),cases);
  let offset=0;const routes=[];
  for(const r of idx.runs){const t=await read(r.trace);assert.equal(dirname(r.trace),dirname(e.routeTracePath));assert.equal(t.label,r.caseId);assert.equal(t.clock,'controlled');assert.equal(t.navigations.length,1);
    assert.equal(new URL(t.navigations[0].url).search,'?task=P06');assert.deepEqual(t.pageErrors,[]);assert.deepEqual(t.resourceErrors,[]);assert.deepEqual(r.result,t.result);assert.ok(t.result.verified);
    const {ticks}=replayNative(t,make);for(const f of t.frames){const primary=e.frames[offset++];assert.ok(primary);for(const k of Object.keys(primary))assert.deepEqual(f[k],primary[k]);
      assert.equal(dirname(f.file),dirname(e.routeTracePath));assert.equal(f.sha256,await sha(f.file));const ix=t.samples.findIndex(s=>s.phase===f.phase&&s.tick===f.tick&&s.attemptId===f.attemptId&&s.browserMs===f.browserMs&&s.wallISO===f.capturedWallISO[0]);
      const sample=t.samples[ix],after=t.samples[ix+1];assert.ok(ix>=0&&after.wallISO===f.capturedWallISO[1]&&sample.tick===after.tick&&after.browserMs===sample.browserMs&&after.timeOrigin===sample.timeOrigin);
      assert.deepEqual(f.position,sample.position);assert.deepEqual(f.hud,sample.hud);}
    routes.push({caseId:r.caseId,ticks,inputs:t.inputs.length,events:t.events.length,frames:t.frames.length});}
  assert.equal(e.frames.length,offset);assert.equal(new Set(e.frames.map(f=>f.file)).size,offset);
  const witness=await rescueWitness(e);assert.equal(witness.samples.length,6,witness.missing);return {routes,witness};
}
async function capabilityAudit(e,createWorld){const p=await read(e.postVictoryGatePath);assert.equal(restartStatus(p,e),'supported');const t=await read(p.trace);assert.equal(t.artifactVersion,e.artifactVersion);assert.equal(t.navigations.length,1);assert.equal(t.clock,'controlled');assert.equal(new URL(t.navigations[0].url).search,'?task=P06');
  assert.deepEqual(t.events,p.events);assert.deepEqual(t.inputs.filter(k=>k.type==='keydown').map(k=>({...k,attempt:k.attemptId})),p.inputs);assert.deepEqual(t.pageErrors,[]);assert.deepEqual(t.resourceErrors,[]);replayNative(t,createWorld);
  assert.equal(p.origin,t.samples[0].timeOrigin);assert.ok(t.samples.every(s=>s.timeOrigin===p.origin));
  for(const [i,name] of ['before','after','moved'].entries()){const f=p.frames[i],s=t.samples.find(x=>x.phase===f.tag);assert.deepEqual(pos(s),p[name]);assert.deepEqual([f.attemptId,f.tick,f.position],[s.attemptId,s.tick,s.position]);assert.equal(await sha(f.file),f.sha256);}
  return {status:'supported',wonAttempt:p.before.attemptId,resetAttempt:p.after.attemptId,positionAfter:p.after.position,positionMoved:p.moved.position};}
async function gateAudit(e){const g=await verifyGate(e.gatePath,e.gameDir);assert.equal(g.artifactVersion,e.artifactVersion);const cases=[];
  for(const c of g.cases){const path=join(dirname(e.gatePath),c.caseId,'trace.json');const tr=await read(path);assert.equal(c.caseId,tr.caseId);assert.equal(tr.scenarioId,'default');assert.equal(tr.notes.replayClock,'virtual');assert.deepEqual(tr.pageErrors,[]);assert.deepEqual(tr.resourceErrors,[]);
    assert.ok(tr.inputs.every(k=>k.trusted));if(c.caseId!=='launch')assert.ok(tr.inputs.some(k=>k.type==='keydown'));cases.push({caseId:c.caseId,status:c.status,nativeInputEvents:tr.inputs.length});}
  return {strictTaskSuccess:g.summary.strictTaskSuccess,journeys:g.summary.journeys,evaluatorVersion:g.evaluatorVersion,cases};}

export async function compose(final=false){
  if(!final&&existsSync(evPath))return {file:evPath,status:(await read(evPath)).soak.status};
  const cfg=await read(join(out,'config.json')),cap=await read(join(out,'capture-index.json')),build=await checkBuild(cfg.gameDir);assert.equal(build.artifactVersion,cfg.artifactVersion);
  const e={...cfg,soakProtocol,source:{designation:'独立 P06 仓库参考游戏衍生构建（只增加胜利后同页原生 R；非模型生成、非原版成绩）',directory:resolve(dirname(self),'../../references/line-of-fire'),referenceDigest:build.referenceVersion,originalStagedDigest:build.originalStagedVersion},
    frames:cap.frames,routeTracePath:cap.index,postVictoryGatePath:postPath,soakTracePath:join(out,'soak-real/trace.json'),soak:{status:'unknown',detail:'Running; no score until 600000 ms are verified.',clock:'real',browserPages:1,elapsedMs:0,normal:0,recoveries:[0,0]},
    notes:['Supplemental build only; no old score or evidence is carried forward. Default normal entry in all cases; never used loadScenario or navigation for restart.',
      'Gate and stills: physical Chrome process, Playwright native key events, controlled rAF clock. Stability: separate single real-clock document. Neither scripted set constitutes a natural player.',
      'Motion: four frames approaching cutoff and two from cutoff onward, selected from the actual finish_rescue event. A full subsequent pulse period is corroboration, not part of the six-frame clip.',
      'Classes are disjoint complete wins: standard; pulse hit, failure, R and win; nonterminal exit without worker, return to rescue and win. Idle time, reset, checkpoint or failure alone never counts.']};
  await gateAudit(e);await postwinGate();await capabilityAudit(e,build.createWorld);const visual=await visualAudit(e,build.createWorld);e.motionWitness=visual.witness;
  if(final){const raw=await read(join(out,'soak-real/result.json')),tr=await read(e.soakTracePath),v=verifyRepeatTrace(raw,tr,build.createWorld);e.soak={status:'completed',elapsedMs:v.elapsedMs,browserPages:1,clock:'real',normal:Math.min(10,v.counts[0]),recoveries:v.counts.slice(1).map(n=>Math.min(10,n)),detail:`${v.checkedMs.toFixed(1)} ms same-page browser span; ${v.wins} disjoint wins, ${v.losses} pulse-hit losses, ${v.restarts} native terminal R restarts.`};
    const a=await auditRepeatSoak(e,out);assert.ok(a.ok,a.reason);}
  const files=[join(out,'config.json'),e.gatePath,e.postVictoryGatePath,(await read(postPath)).trace,e.routeTracePath,...(await read(e.routeTracePath)).runs.map(r=>r.trace),...(final?[e.soakTracePath,join(out,'soak-real/result.json'),join(out,'soak-real/end.png')]:[])];
  e.fileDigests=Object.fromEntries(await Promise.all(files.map(async f=>[relative(out,f),await sha(f)])));await save(evPath,e);return {file:evPath,status:e.soak.status,motionFrames:e.motionWitness.samples.map(s=>s.frame)};
}

export async function verifyAll(){
  const e=await read(evPath),cfg=await read(join(out,'config.json'));for(const k of Object.keys(cfg))assert.deepEqual(e[k],cfg[k]);
  for(const [path,hash] of Object.entries(e.fileDigests))assert.equal(await sha(join(out,path)),hash,path);
  const b=await checkBuild(e.gameDir);assert.equal(e.source.originalStagedDigest,b.originalStagedVersion);assert.notEqual(b.originalStagedVersion,b.artifactVersion);assert.equal(b.artifactVersion,e.artifactVersion);assert.equal(e.source.referenceDigest,b.referenceVersion);
  const gate=await gateAudit(e),capability=await capabilityAudit(e,b.createWorld),{routes,witness}=await visualAudit(e,b.createWorld);assert.deepEqual(witness,e.motionWitness);
  const a=await auditRepeatSoak(e,out);assert.ok(a.ok,a.reason);const raw=await read(a.file),tr=await read(e.soakTracePath),details=verifyRepeatTrace(raw,tr,b.createWorld);
  return {id:e.id,artifactVersion:e.artifactVersion,originalStagedDigest:b.originalStagedVersion,buildManifest:b.manifest,gate,capability,routes,witness,soak:{...a,...details,
    clock:'real',browser:tr.browser,startedAt:raw.startedAt,endedAt:tr.samples.at(-1).wallISO,inputs:tr.inputs.length,samples:tr.samples.length,events:tr.events.length,navigations:tr.navigations.length,
    maxSamplingGapMs:tr.samples.reduce((max,s,i)=>Math.max(max,i?s.browserMs-tr.samples[i-1].browserMs:0),0)},points:stabilityPoints(a.checkedMs,a.counts)};
}
export async function finalize(){const published=existsSync(join(out,'audit.json'))&&existsSync(join(out,'report.md'));
  if(!published)await compose(true);const a=await verifyAll();const s=a.soak,w=a.witness,p=a.points;
  if(published){assert.deepEqual(await read(join(out,'audit.json')),a);return {file:join(out,'report.md'),counts:s.counts,elapsedMs:s.elapsedMs,checkedMs:s.checkedMs,points:p};}
  await save(join(out,'audit.json'),a);
  const e=await read(evPath),idx=await read(e.routeTracePath),winPath=idx.runs.find(r=>r.caseId==='finish_rescue').trace;
  const md=`# P06 · 胜利后同页 R 的独立补测\n\n构建 \`${a.artifactVersion}\`；对照原打包构建 \`${a.originalStagedDigest}\`。两者仅 \`world.mjs\` 中的 R 判定不同：P06 胜利后也走已有的重置路径。未改动原游戏、原报告，旧版成绩不回填。\n\n## 结果\n\n| 项 | 核实结果 | 得分 |\n|---|---:|---:|\n| 原生键功能 gate | ${a.gate.cases.length}/10，旅程 ${a.gate.journeys.passed}/2 | 准入，不计分 |\n| 同一页面实钟稳定性 | ${s.checkedMs.toFixed(1)} ms | ${p.continuous}/10 |\n| 标准救援撤离 | ${s.counts[0]}/10 | ${p.delivery}/5 |\n| 中弹→R→通关 / 先到出口遭拒→折返救援→通关 | ${s.counts[1]}/10、${s.counts[2]}/10 | ${p.recovery}/5 |\n| **稳定性小计** | **${s.wins} 次独立完成** | **${p.subtotal}/20** |\n\n实测 ${s.startedAt} 至 ${s.endedAt}（UTC）；宿主单调钟 ${s.elapsedMs} ms，墙钟样本间隔 ${s.wallMs} ms。Chrome ${s.browser}，主文档导航 ${s.navigations} 次（仅首次进入），在一个 timeOrigin 内记录 ${s.samples} 个采样、${s.inputs} 个可信键盘事件、${s.events} 个原生游戏事件，最大采样间隔 ${s.maxSamplingGapMs.toFixed(1)} ms。${s.restarts} 次原生 R = ${s.wins} 次胜后重开 + ${s.losses} 次中弹重试。等待不算游戏局数；三类轮换且互斥。未对自然玩家、主观体验或留存评分。\n\n## 可复核材料\n\n- [可玩配置](config.json)（入口 \`/?task=P06\`）与[功能 gate](gate/P06/report.json)：真实浏览器、受控 rAF、默认入口；武装工人负例靠原生步行抵达，未使用本地场景。\n- [独立胜后能力 gate](postwin-gate/report.json)：victory → R → 新 attempt、发射器重新启用、工人未救、起点复位 → 原生 D 可移动。[胜利](postwin-gate/victory.png) / [R 后](postwin-gate/same-page-restarted.png) / [重新移动](postwin-gate/control-restored.png)。\n- [evidence.json](evidence.json)、[实钟汇总](soak-real/result.json)、[原始实钟输入/事件/位置](soak-real/trace.json)、[实钟终帧](soak-real/end.png)、[逐轮离线复核与构建文件哈希](audit.json)。\n- 新版 [截图索引](${relative(out,e.routeTracePath)}) / [标准旅程原始 trace](${relative(out,winPath)})。${e.frames.length} 张受控实际游戏截图；其中用于动态定位的 6 帧按原生关机事件锚定：${w.samples.map(v=>'['+v.frame+'@'+v.tick+']('+relative(out,e.frames[Number(v.frame.slice(1))-1].file)+')').join('，')}。前四帧保留移动，后两帧覆盖关机；关机后完整周期的无新脉冲由 trace 佐证，不当成动画。\n\n## 离线复验与集成\n\n在 PWB 根目录运行 \`node scripts/experience/rescue-repeat-report.mjs verify\`。校验游戏与授权变更、gate 和截图摘要、时钟/页面连续性，并以逐键逐 tick 离线重演对照每个位置及原生事件。离线重演只作复核，不计入浏览器计时或局数。\n\n\`auditRepeatSoak(e, dir)\` 导出于 \`scripts/experience/rescue-repeat-audit.mjs\`；路由条件 \`e.soakProtocol === 'rescue-repeat-1'\`。目标每类 10 次，时长与两类恢复依各自上限封顶，不从一种借给另一种。\n`;
  const tmp=join(out,'report.md.tmp');await writeFile(tmp,md);await rename(tmp,join(out,'report.md'));return {file:join(out,'report.md'),counts:s.counts,elapsedMs:s.elapsedMs,checkedMs:s.checkedMs,points:p};}
if(process.argv[1]&&resolve(process.argv[1])===self){const fn={snapshot:()=>compose(false),finalize,verify:async()=>{const a=await verifyAll();if(existsSync(join(out,'audit.json')))assert.deepEqual(a,await read(join(out,'audit.json')));return {ok:true,artifactVersion:a.artifactVersion,counts:a.soak.counts,ms:a.soak.checkedMs,points:a.points};}}[process.argv[2]];assert.ok(fn,'snapshot|finalize|verify');console.log(await fn());}
