// Order reversal and evidence ablation on real, unprompted P05 traversals. Not gameplay scores.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {judgePacket} from './judge.mjs';

export function stimuli(p){
  assert.ok(p.id==='P05'&&p.coreProtocol==='playthrough-core-2');
  const sides=p.pairEvidence.choice;assert.ok(sides.length===2&&sides[0].run===sides[1].run&&new Set(sides.map(r=>r.branch)).size===2,'Need two native traversals from the same natural player');
  return ['route','endpoint'].flatMap(scope=>[false,true].map(reverse=>{
    const pair=reverse?sides.toReversed():sides, endpoint=scope==='endpoint';
    const records=pair.map((r,i)=>({source:'model',frame:`F00${i+1}`,...(!endpoint&&{contextFrame:`F00${i+3}`}),condition:r.condition,
      action:endpoint?`实际走${r.branch==='lower'?'下':'上'}路抵达出口`:r.action,outcome:endpoint?'同一出口出现胜利终态':r.outcome}));
    const frames=pair.map(r=>({kind:'contrast',phase:'observation',file:endpoint?r.terminalFile:p.frames[Number(r.frame.slice(1))-1].file}));
    if(!endpoint)frames.push(...pair.map(r=>({...p.frames[Number(r.contextFrame.slice(1))-1],phase:'earlier'})));
    assert.ok(frames.every(f=>typeof f.file==='string')&&frames[0].file!==frames[1].file);
    return {scope,reverse,packet:{id:p.id,artifactVersion:p.artifactVersion,coreProtocol:p.coreProtocol,frames,notes:[],pairEvidence:{choice:records}}};
  }));
}
export function verdict(grades){
  const full=grades.slice(0,2),end=grades.slice(2);
  if(grades.length!==4||new Set(grades.map(g=>g.requestId)).size!==4||grades.some(g=>g.validationFailure||!g.requestId||![null,0,1,2,3,4].includes(g.level))||full.some(g=>g.level===null))return 'insufficient';
  const stable=pair=>pair[0].level===null||pair[1].level===null?pair[0].level===pair[1].level:Math.abs(pair[0].level-pair[1].level)<=1;
  return full.every(g=>g.level>=3)&&end.every(g=>g.level===null||g.level<=2)&&stable(full)&&stable(end)?'pass':'needs-review';
}
const packetDigest=p=>createHash('sha256').update(JSON.stringify(p)).digest('hex');
export function validateCalibration(c,p,model){
  assert.ok(c.kind==='calibration-not-score'&&c.id===p.id&&c.artifactVersion===p.artifactVersion&&c.coreProtocol===p.coreProtocol&&c.packetDigest===packetDigest(p),'Calibration identity / packet mismatch');
  assert.deepEqual(c.cases,stimuli(p));assert.ok(c.grades.every(g=>g.model===model&&g.id==='decisions-control')&&verdict(c.grades)==='pass','P05 choice calibration is incomplete or did not pass');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [file,out,mode]=process.argv.slice(2);assert.ok(file&&out&&['--prepare','--judge'].includes(mode),'calibrate-choice.mjs P05-PACKET NEW-JSON --prepare|--judge');
  const p=JSON.parse(await readFile(file));const cases=stimuli(p),grades=[];
  // Reserve output before any paid request. Preserve progress, never replace prior runs.
  const {open}=await import('node:fs/promises');const handle=await open(out,'wx');await handle.close();
  const save=async()=>writeFile(out,JSON.stringify({id:p.id,artifactVersion:p.artifactVersion,coreProtocol:p.coreProtocol,
    kind:'calibration-not-score',packetDigest:packetDigest(p),result:grades.length===4?verdict(grades):'not-tested',cases,grades},null,2)+'\n');
  await save();if(mode==='--judge')for(const c of cases){const r=await judgePacket(c.packet,{isolateInvalidGrades:true});
    const item=r.items.find(x=>x.id==='decisions-control'),receipt=r.requests[0];grades.push({...item,requestId:receipt?.requestId,validationFailure:receipt?.validationFailure,model:r.model});await save();}
}
