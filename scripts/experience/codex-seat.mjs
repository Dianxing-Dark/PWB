// Interactive, isolated qualitative seat. Only the PNG and controls cross the
// player boundary. The private native ledger is written after play, not streamed.
import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createInterface} from 'node:readline/promises';
import {serveReference} from '../server.mjs';
import {artifactDigest,startBrowser} from '../browser-evaluation.mjs';
import {openNative,get,events} from './native-page.mjs';
const [id,seat]=process.argv.slice(2);assert.ok(['P01','P02'].includes(id)&&/^case-[1-9]$/.test(seat));
const native=JSON.parse(await readFile(`runs/pwb-exp-dec06/plates/${id}/evidence.json`));assert.equal(await artifactDigest(native.gameDir),native.artifactVersion);
const out=resolve('runs/agent-cohort-001/codex',id,seat);await mkdir(resolve(out,'..'),{recursive:true});await mkdir(out);
const server=await serveReference(0,native.gameDir);let browser,page,rl;
const r={id,seat,artifactVersion:native.artifactVersion,protocol:'qualitative-codex-seat-1',actions:[],frames:[],decisions:[]};
try{
  ({browser}=await startBrowser({angleBackend:process.platform==='darwin'?'metal':'swiftshader'}));page=await openNative(browser,server,native);
  rl=createInterface({input:process.stdin,output:process.stdout});
  const shot=async phase=>{const file=join(out,`screen-${String(r.frames.length).padStart(2,'0')}.png`);await page.screenshot({path:file,timeout:45000});const state=await get(page);r.frames.push({file,phase,state});console.log('SCREEN',file);return state;};
  console.log('Goal: complete the game. WASD to move/push, R to retry. Enter 1–4 key:milliseconds commands (w/a/s/d/r/wait), or stop.');
  async function play(phase,budget){let used=0;for(let turn=0;turn<24&&budget-used>=16;turn++){
    await shot(phase);const line=(await rl.question('MOVE> ')).trim();r.decisions.push({phase,line});if(line==='stop')return 'player-stopped';
    const cmds=line.split(/\s+/).map(s=>s.split(':'));assert.ok(cmds.length<=4&&cmds.every(([k,n])=>['w','a','s','d','r','wait'].includes(k)&&Number.isInteger(+n)&&+n>=16&&+n<=5000));
    for(const [k,n] of cmds){if(budget-used<16)break;const ms=Math.min(+n,budget-used),before=await get(page);if(k!=='wait')await page.keyboard.down(k);
      try{await page.clock.runFor(ms);}finally{if(k!=='wait')await page.keyboard.up(k);}const after=await get(page);used+=ms;r.actions.push({key:k,ms,before,after,phase});
      if(phase==='first'&&after.outcome==='victory'&&(await events(page)).some(e=>e.attemptId===after.attemptId&&e.type==='outcome_changed'&&e.data.outcome==='victory'))return 'victory';}}
    return 'budget';}
  r.first=await play('first',75000);
  if(r.first==='victory'){await shot('milestone');const answer=(await rl.question('Finished. You can exit or continue freely; either is fine. CHOICE (exit/continue)> ')).trim();assert.ok(['exit','continue'].includes(answer));r.choice=answer;if(answer==='continue')r.optional=await play('optional',90000);}
  await shot('final');r.events=await events(page);console.log('DONE',r.first,r.choice??'no offer');
}catch(e){r.error=e.message;throw e;}finally{rl?.close();await writeFile(join(out,'private-ledger.json'),JSON.stringify(r,null,2)+'\n',{flag:'wx'});await browser?.close();await server.close();}
