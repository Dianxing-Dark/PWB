// Rebuild the adapted packets and audit actual image/trace eligibility, without a model or scores.
import {execFileSync} from 'node:child_process';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import assert from 'node:assert/strict';
import {judgePacket} from './judge.mjs';
import {stimuli} from './calibrate-choice.mjs';
const [src,dest]=process.argv.slice(2);assert.ok(src&&dest,'verify-core.mjs ARCHIVED-EVIDENCE-ROOT NEW-DIR');
const out=resolve(dest);await mkdir(out);const summaries=[];
const read=async f=>JSON.parse(await readFile(f));
for(const [id,folder] of Object.entries({P01:'plates/P01',P02:'plates/P02',P05:'keys',P06:'rescue'})){
  const packet=join(out,`${id}-packet.json`);
  const args=[join(src,folder,'evidence.json'),join(src,'model',id),packet];
  if(['P02','P05'].includes(id))args.push(join(src,'supplement',id));
  execFileSync(process.execPath,['scripts/experience/packet.mjs',...args]);
  const p=await read(packet),preflight=await judgePacket(p,{preflightOnly:true}),counts={};
  for(const w of p.segmentAudit.windows){for(const k of new Set([...w.tags,...(w.hazard?['操作前提到危险']:[])]))counts[k]=(counts[k]??0)+1;}
  const {windows,routes,...audit}=p.segmentAudit;
  summaries.push({id,artifactVersion:p.artifactVersion,...audit,firstDecisionWindows:windows.length,windowsWithObservation:counts,
    preflight:preflight.items,choice:p.pairEvidence.choice,pacing:p.pairEvidence.pacing,
    strategy:['baseline','adjusted','repeated'].map(role=>({role,metrics:p.strategy?.[role]?.metrics})),validComparison:p.strategy?.validComparison===true});
  if(id==='P05'){
    const cases=stimuli(p);for(const c of cases){const r=await judgePacket(c.packet,{preflightOnly:true});c.ready=r.items.find(i=>i.id==='decisions-control').ready;}
    await writeFile(join(out,'P05-calibration.json'),JSON.stringify({result:'not-tested',cases},null,2)+'\n',{flag:'wx'});
  }
  console.log(`${id}: ${windows.length} first-phase windows; judge-ready: ${preflight.items.filter(i=>i.ready).map(i=>i.id).join(', ')}`);
}
await writeFile(join(out,'audit.json'),JSON.stringify({protocol:'playthrough-core-2',kind:'evidence-audit-not-scores',games:summaries},null,2)+'\n',{flag:'wx'});
