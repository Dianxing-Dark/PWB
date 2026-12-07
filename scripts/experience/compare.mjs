// Rebuild four playthrough reports from frozen local results. No API calls. Refuse overwrite.
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {dirname,join,relative,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {main as score} from './score.mjs';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
if(process.argv.length!==4) throw Error('Usage: compare.mjs EVIDENCE-ROOT NEW-REPORT-DIR');
const src=resolve(process.argv[2]),out=resolve(process.argv[3]);await mkdir(out,{recursive:false});
const load=async f=>JSON.parse(await readFile(f));const summaries=[];let branch;
const srcs={P01:'plates/P01',P02:'plates/P02',P05:'keys',P06:'rescue'};
const modes={P01:'3D 双压板',P02:'2D 双压板',P05:'双路线钥匙',P06:'危险区救援（参考版）'};
const fmt=n=>Number(n.toFixed(2));
for(const [id,folder] of Object.entries(srcs)){
  const native=join(src,folder,'evidence.json'),behavior=join(src,'model',id),judge=join(src,'final-judges','playthrough',id+'.json');
  const data=await score([native,behavior,judge,join(out,id+'.md')]);
  const ss=data.cohort.samples,valid=ss.filter(s=>s.eligible),wins=ss.filter(s=>s.won).length;
  const release=data.qual.status==='PASS'&&data.cohort.complete&&wins>0&&data.total.full;
  summaries.push({id,origin:id==='P06'?'reference':'generated',gate:data.qual.status,scheduled:6,naturalWins:wins,
    offers:ss.filter(s=>s.offered).length,eligible:valid.length,continued:valid.filter(s=>s.continued).length,
    measuredWeight:data.total.weight,total:release?fmt(data.total.earned):null,bounds: data.qual.status==='PASS'?[fmt(data.total.lower),fmt(data.total.upper)]:null,
    items:data.rows.map(r=>({id:r.id,weight:r.weight,status:r.fraction==null?'UNKNOWN':'measured',points:r.fraction==null?null:fmt(r.weight*r.fraction)}))});
  if(id==='P05'){branch=[];for(const v of valid){const t=await load(join(behavior,v.run,'trace.json')),first=t.firstWin.traversedBranch;
    const other=first==='upper'?'lower':'upper';const acts=t.actions.filter(a=>a.phase==='optional'&&a.after.attemptId!==t.firstWin.attemptId);
    const crossed=acts.some(a=>a.after.traversedBranch===other),won=acts.some(a=>a.after.traversedBranch===other&&a.after.outcome==='victory'&&t.events.some(e=>e.attemptId===a.after.attemptId&&e.tick===a.after.tick&&e.type==='outcome_changed'&&e.data.outcome==='victory'));
    branch.push({run:v.run,first,crossedOther:crossed,completedOther:won});}}
}
const summary={date:'2026-12-06',protocol:'P04-v0.2 weights, task-specific anchors and legal controls',source:relative(out,src),games:summaries,branchFollowupP05:branch};
await writeFile(join(out,'summary.json'),JSON.stringify(summary,null,2)+'\n',{flag:'wx'});
const lines=['# P04 评测在四款完整通关任务上的实测','','2026-12-06。前三项为冻结的 Codex 基线；P06 是仓库参考实现，不是模型生成作品。每款 6 个独立开局，Qwen 只看玩家可见画面和自己的近期操作，状态与事件只用于事后核验。','',
'| 游戏 | 功能资格 | 原生首通 / 开局 | 实际续玩 / 有效样本 | 已测权重 /100 | 体验分或证据区间 /100 |','|---|---|---:|---:|---:|---:|'];
for(const s of summaries)lines.push(`| [${s.id} ${modes[s.id]}](${s.id}.md) | ${s.gate} | ${s.naturalWins}/6 | ${s.eligible?s.continued+'/'+s.eligible:'—'} | ${s.measuredWeight} | ${s.total??(s.bounds?s.bounds.join('–')+'（区间）':'不发布')} |`);
lines.push('', '区间不是置信区间，而是未取证分项按可能范围保留的界限；不能取中点冒充总分。续玩少于 4 个有效选择时，不计算续玩得分。实测不能同页重开的构建不产生退出样本。', '',
`P05：${branch.filter(x=>x.first==='lower').length}/${branch.length} 个有效样本首先从下层通关；自由续玩中 ${branch.filter(x=>x.crossedOther).length} 个实际穿过另一分支的门，${branch.filter(x=>x.completedOther).length} 个经另一分支触发胜利。只认同一尝试的分支状态和胜利事件，不以模型自述替代。`, '',
'**策略对照：**预先选第一个自然开局为基线，不另挑顺利开局。P02 首局返回了不合格式的操作，保留为技术异常，另用一次不计入续玩分母的独立基线/调整/重放。P05 初次策略组选了另一条路线，因此不可比；另在相同路线做专项对照。较早的裁判管线试跑不与最终分数混合。', '',
'**范围与限制：**方案迁移不代表结果和 P04 原版可直接排名。研究玩家与独立裁判均为 qwen4-max，未做人类试玩；游戏输入时长不是模型推理时长。资格/稳定性、自然通关、规定回放、自由续玩分开记。原始图片、事件、API 回执和逐步操作保存在本机 `runs/pwb-exp-dec06`，未写入密钥。', '',
`[20 个单/组合机制参考任务的分项实测](${relative(out,join(root,'experiments/local-experience-pilot-001/README.md'))}) · [源数据目录](${relative(out,src)}/) · [机器可读汇总](summary.json)`,'');
await writeFile(join(out,'README.md'),lines.join('\n'),{flag:'wx'});console.log(lines.slice(4,10).join('\n'));
