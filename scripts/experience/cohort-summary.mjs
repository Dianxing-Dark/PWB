// Offline finalizer. The first complete panel in the declared order is reported,
// never a maximum over panels. Standardized takeover is a separate instrument.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile,writeFile,mkdir,mkdtemp,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,join,relative,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {main as score} from './score.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url)),exp=join(root,'experiments/agent-cohort-001'),run=join(root,'runs/agent-cohort-001'),old=join(root,'experiments/playthrough-formal-002');
const ids=['P01','P02','P05','P06'],read=async f=>JSON.parse(await readFile(f));
const fmt=n=>n==null?'不发布':Number(n.toFixed(2));
const sum=a=>a.reduce((x,y)=>x+y,0),sha=x=>createHash('sha256').update(x).digest('hex');
const close=(a,b)=>a==null||b==null?a===b:Math.abs(a-b)<.0011;
export function checkedComposite(base,group){
  assert.ok(base.gate==='PASS'&&base.artifactVersion===group.artifactVersion&&group.complete&&group.valid>=4&&group.registered===6&&group.started===6);
  assert.deepEqual(base.items.map(r=>r.id).slice(9),['optional-continuation','optional-active-time']);
  assert.deepEqual(group.items.map(r=>r.id),['standardized-optional-continuation','standardized-optional-active-time']);
  const items=[...base.items.slice(0,9).map(({id,weight,points})=>({id,weight,points})),...group.items];
  assert.ok(items.length===11&&sum(items.map(r=>r.weight))===100&&items.every(r=>Number.isFinite(r.points)&&r.points>=0&&r.points<=r.weight));
  return {items,total:sum(items.map(r=>r.points))};
}
async function runSummary(out){
  await mkdir(out,{recursive:true});const temp=await mkdtemp(join(tmpdir(),'pwb-panel-audit-'));
  const rel=f=>relative(out,f),arch=await read(join(old,'summary.json')),roster=await read(join(exp,'codex-seats.json'));
  assert.equal(new Set([...roster.P01,...roster.P02,...roster.P06,...Object.values(roster.qualitativeOnly)]).size,20);
  // Independent reconstruction from the native actions, provider receipts and PNGs.
  execFileSync(process.execPath,[join(root,'scripts/experience/standardized.mjs'),'audit']);
  const std=await read(join(run,'standardized/report.json')),games=[],dates='2026-12-07';
  const prior=id=>arch.games.find(g=>g.id===id);
  try{for(const id of ids){
    const panels=[];let q;
    if(id==='P05'){
      const o=prior(id),d=await score([join(root,'runs/pwb-exp-dec06/keys/evidence.json'),join(root,'runs/pwb-exp-dec06/model/P05'),join(root,'runs/experience-formal-003/P05.json'),join(temp,'P05.md')]);
      assert.ok(d.total.full&&d.qual.status==='PASS'&&close(d.total.earned,o.score));
      q={...o,player:'qwen4-max',playerProtocol:'single-frame-1 (prior)',wins:o.won,valid:o.eligible,continues:d.cohort.samples.filter(s=>s.continued).length,source:rel(join(old,'P05.md'))};panels.push(q);
    }else for(const who of ['qwen','codex']){
      const part=who==='qwen'&&id==='P02'?'qwen-typed-intent':who==='codex'&&id==='P01'?'codex-first-win':who;
      const f=join(exp,part,id+'.json'),g=await read(f),s=g.sources;
      const d=await score([s.native,s.cohort,s.judge,join(temp,`${who}-${id}.md`)]);
      assert.ok(d.qual.status==='PASS'&&d.soak.ok&&d.cohort.complete&&d.cohort.independent===6&&close(g.earned,d.total.earned));assert.equal(g.coveredWeight,d.total.weight);
      assert.deepEqual(g.items.map(r=>r.points),d.rows.map(r=>r.fraction==null?null:r.weight*r.fraction));
      assert.equal(g.wins,d.cohort.samples.filter(s=>s.won).length);assert.equal(g.valid,d.cohort.samples.filter(s=>s.eligible).length);
      if(who==='codex'){assert.equal(g.player,'codex-native-blind-1');assert.equal(roster[id].length,6);}
      const p={...g,source:rel(join(exp,part,id+'.md')),verifiedJson:rel(f),resultSHA256:sha(await readFile(f))};panels.push(p);if(who==='qwen')q=p;
    }
    const chosen=panels.find(p=>p.score!=null);assert.ok(chosen&&chosen.starts===6&&chosen.valid>=4&&chosen.items.length===11&&chosen.items.every(r=>r.points!=null)&&close(sum(chosen.items.map(r=>r.points)),chosen.score));
    const group=std.games.find(g=>g.id===id),base=id==='P06'?q:prior(id),composite=checkedComposite(base,group);
    games.push({id,version:id==='P06'?'独立胜后可重玩版':'原冻结版',natural:{source:chosen.source,player:chosen.player,score:chosen.score,items:chosen.items,wins:chosen.wins,eligible:chosen.valid,continued:chosen.continues},
      panels:panels.map(p=>({player:p.player,source:p.source,wins:p.wins,eligible:p.valid,continued:p.continues,score:p.score,missing:p.items.filter(i=>i.points==null).map(r=>r.id)})),
      standardized:{artifactVersion:group.artifactVersion,baseSource:id==='P06'?q.source:rel(join(old,id+'.md')),source:rel(join(run,'standardized/report.md')),exits:group.exits,eligible:group.valid,...composite}});
  }}finally{await rm(temp,{recursive:true,force:true});}
  const lines=['# 四款游戏：Agent 实际试玩与完整评估','',`${dates}。自然组中每款都有 11/11 个可计分项。先报告主 Qwen 批次；若其不满足发布门槛，则报告独立完整的 Codex 批次，不按高分选组。P05 保留此前完整自然组。P06 的完整分数属于只增加胜后 R 的独立构建。玩家不同，不按这里的总分给游戏排统一名次。`,
    '', '| 游戏及版本 | 自然玩家 | 独立首通 / 6 | 有效选择 | 实际继续 | 完整体验分 / 100 |','|---|---|---:|---:|---:|---:|',
    ...games.map(g=>`| [${g.id} · ${g.version}](${g.natural.source}) | ${g.natural.player} | ${g.natural.wins} | ${g.natural.eligible} | ${g.natural.continued} | **${fmt(g.natural.score)}** |`),
    '', '## 44 项实得分（自然组）','','| 分项 / 权重 | P01 | P02 | P05 | P06 新版 |','|---|---:|---:|---:|---:|',
    ...games[0].natural.items.map(({name,weight,id},i)=>{assert.ok(games.every(g=>g.natural.items[i].id===id));return `| ${name} / ${weight} | ${games.map(g=>fmt(g.natural.items[i].points)).join(' | ')} |`;}),
    '', '## 其他自然批次也保留：不合并分母，不挑成功席位','', '| 游戏 | 玩家 | 首通 / 6 | 有效选择 | 继续 | 总分 | 未测项 |','|---|---|---:|---:|---:|---:|---|',
    ...games.flatMap(g=>g.panels.map(p=>`| [${g.id}](${p.source}) | ${p.player} | ${p.wins} | ${p.eligible} | ${p.continued} | ${fmt(p.score)} | ${p.missing.join(', ')||'无'} |`)),
    '', 'P01 有两个 Codex 回答在续玩提示处输入了不合法的选项。首通前的逐帧、按键、胜利事件及重开能力可独立核实，因此算首通，不算退出也不算继续。P02 的 Qwen 组有 5 次有效退出（不是没有证据）。Codex 组六局全通，但所选路线相似，缺少「选择与掌控感」的后果对照，不追补分。P06 的 Qwen 组 3 个有效选择，含 1 个技术超时的开局仍在登记。',
    '', '## 同一 Qwen 条件的标准化测量（不同仪器，不是自然留存）','',
    '前三款固定使用同构建既有 Qwen 画面、玩法和稳定性九项；新版 P06 使用其重新评级的九项。最后两项改测看过合法键盘示范后是否接手、接手后有效时长。它们不是主动首通，不能补到上表分母。',
    '', '| 游戏 | 前九项 / 90 | 主动接手 / 有效选择 | 接手两项 / 10 | 标准体验分 / 100 |','|---|---:|---:|---:|---:|',
    ...games.map(g=>{const s=g.standardized;return `| ${g.id} | ${fmt(sum(s.items.slice(0,9).map(r=>r.points)))} | ${s.eligible-s.exits}/${s.eligible} | ${fmt(sum(s.items.slice(9).map(r=>r.points)))} | ${fmt(s.total)} |`;}),
    '', '自然组与示范后的意愿确实不同：P05 自主首通的 6 个模型玩家都接着玩，独立示范组的 6 个模型玩家都退出。不能以示范代替自然首通。',
    '', '## 证据和限制','',
    `- [预登记](${rel(join(exp,'preregistration.md'))}) · [每席独立 Codex 会话](${rel(join(exp,'codex-seats.json'))}) · [逐样本标准体验报告](${rel(join(run,'standardized/report.md'))})。新采集 18 个 Qwen 自然开局、18 个 Codex 正式盲玩开局、24 个示范后选择；另有 2 个 Codex 探索案例不计分。`,
    `- [P06 新版与同页实钟核验](${rel(join(run,'rescue-repeat/report.md'))})：门槛 10/10，在同一页面真实运行超过 600 秒，标准救援、中弹恢复、提前进出口遭拒后恢复各完成 10 次；40 次原生 R，未刷新。旧版完整性限制见[原报告](${rel(join(old,'P06.md'))})，不回填。`,
    `- P02 盲评修正：原始理由中的速度单位如 px/s 触发了不允许路径的保护，导致两个条目未提交。只投影「先前提到危险」这个结构化事实，实际按键、轨迹、图像及隐私检查不变。[首轮](${rel(join(exp,'qwen/P02.md'))})与[定向修正](${rel(join(exp,'qwen-typed-intent/P02.md'))})均保留。`,
    '- 六个开局是 pilot 样本量；0 是在这些有效机会里观察到的行为，不是人类留存率。所有非空分数使用原权重，不对缺项做百分制外推。',
    '', '[机器可读分项、版本和来源](summary.json)'];
  await writeFile(join(out,'summary.json'),JSON.stringify({date:dates,kind:'agent-cohort-results',naturalItemsScored:44,standardizedItemsScored:44,games},null,2)+'\n',{flag:'wx'});
  await writeFile(join(out,'README.md'),lines.join('\n')+'\n',{flag:'wx'});console.log(games.map(g=>`${g.id} natural ${fmt(g.natural.score)}, standardized ${fmt(g.standardized.total)}`).join('\n'));
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await runSummary(resolve(process.argv[2]??exp));
