import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { advance, initial, shiftOptions } from '../campaign/engine.mjs';
import { fixtures } from './campaign-fixtures.mjs';
import { actionsFor, observationKey, openSeat, tokenFor } from './campaign-native.mjs';

const mapPaths = (prefix, files) => files.map(file=>`${prefix}/${file}`);
const hash = async path => createHash('sha256').update(await readFile(path)).digest('hex');
const hudFacts = r => ({action:r.token,accepted:!r.events.some(e=>e.type==='action_blocked'),
  turn:r.after.turn,status:r.after.status,feedback:r.feedback,events:r.events});

export async function collectContrasts({browser,url,game,out,generated=false}) {
  const route=fixtures(game,0);
  const scan = initial(game,route.level);
  const native=await openSeat(browser,url,game,join(out,'controlled'),{generated});
  let entry, scene, motion, choices, pacing;
  let fork=null, prefix=[], planned=scan;
  for(const [idx,action] of route.win.entries()) {
    const before=planned;
    const best=advance(game,route.level,before,action);
    const bestToken=tokenFor(game,route.level,before,action);
    const options=actionsFor(game).filter(token=>token!==bestToken);
    for(const token of options){
      let alt;
      if(game.family==='operations') alt=shiftOptions(game.mode,route.level,before)[Number(token)-1].id;
      else if(game.family==='network') alt={1:'route1',2:'route2',GO:'dispatch',UNDO:'undo'}[token]??token;
      else alt={U:'up',D:'down',L:'left',R:'right',W:'wait',E:'pulse'}[token];
      const other=advance(game,route.level,before,alt);
      if(before.status!=='active' || ['wait','route1','route2','undo'].includes(action) || (game.family==='network'&&['UNDO','GO','1','2'].includes(token)) || other.events.some(e=>e.type==='action_blocked') ||
        !other.events.length || (observationKey(best.state)===observationKey(other.state)&&best.state.status===other.state.status)) continue;
      const significant = other.state.status==='failed'||best.events.some(e=>['cargo_pushed','marker_collected','portal_used','gate_entered','ford_entered','decoy_used','escort_recruited','lamp_recharged','dispatch_accepted'].includes(e.type));
      if(!fork || (!fork.significant && significant)) fork={idx,token,bestToken,significant};
      if(significant) break;
    }
    if(fork?.significant) break;
    planned=best.state;
  }
  try {
    entry=await native.shot('entry');
    prefix.push(entry);
    for(const [i,action] of route.win.entries()) {
      const atFork=i===fork?.idx;
      if(atFork) choices={beforeA:await native.shot('choice-a-before')};
      const row=await native.press(tokenFor(game,native.level,native.state,action),'canonical');
      if(i<14) prefix.push(await native.shot('ordered'));
      if(atFork){choices.afterA=await native.shot('choice-a-after'); choices.a=hudFacts(row);}
    }
    assert.equal(native.state.status,'cleared');
    const end=await native.shot('sector-one-clear');
    await native.press('NEXT','canonical');
    scene=await native.shot('sector-two-entry');
    const scenes=mapPaths('controlled',[entry,scene,end]);
    const candidates=[];
    for(let i=0;i+4<=prefix.length;i++){
      const files=prefix.slice(i,i+4);
      const unique=new Set(await Promise.all(files.map(file=>hash(join(out,'controlled',file)))));
      const transitions=native.rows.slice(i,i+3);
      if(unique.size>=3 && transitions.every(r=>r.before.attempt===r.after.attempt) &&
        transitions.filter(r=>r.after.turn>r.before.turn).length>=2)
        candidates.push({ files:mapPaths('controlled',files), actions:transitions.map(hudFacts), index:i });
    }
    motion=candidates.find(c=>c.index>0&&c.index<=fork?.idx&&fork.idx<c.index+3)??candidates[0]??null;
    if(fork&&choices){
      const other=await openSeat(browser,url,game,join(out,'alternative'),{generated});
      try {
        for(const action of route.win.slice(0,fork.idx)) await other.press(tokenFor(game,other.level,other.state,action),'contrast');
        const before=await other.shot('choice-b-before');
        const row=await other.press(fork.token,'contrast');
        choices={ ...choices, beforeA:`controlled/${choices.beforeA}`,afterA:`controlled/${choices.afterA}`,
          beforeB:`alternative/${before}`,afterB:`alternative/${await other.shot('choice-b-after')}`,
          b:hudFacts(row),startIdentical:JSON.stringify(native.rows[fork.idx].before)===JSON.stringify(row.before),
          distinctOutcome:observationKey(row.after)!==observationKey(native.rows[fork.idx].after) || row.after.status!==native.rows[fork.idx].after.status };
      } finally {await other.close();}
    }
    const retry=await openSeat(browser,url,game,join(out,'deviation'),{generated});
    try {
      const start=await retry.shot('before');
      for(const action of route.loss) await retry.press(tokenFor(game,retry.level,retry.state,action),'setback');
      const setback=await retry.shot('setback');
      if(game.family==='network') {
        // Both start with the same empty route editor and submit complete legal adjacencies.
        // A dispatch-level refusal is the *consequence* of the alternative, not an invalid input.
        const a=native.rows.filter(r=>r.token!=='NEXT').map(hudFacts);
        const b=retry.rows.map(hudFacts);
        assert.deepEqual(native.rows[0].before,retry.rows[0].before);
        const codes=b.at(-1).events.map(e=>e.code);
        assert.ok(codes.includes(route.negative));
        choices={beforeA:`controlled/${entry}`,afterA:`controlled/${end}`,beforeB:`deviation/${start}`,afterB:`deviation/${setback}`,
          a:{accepted:true,actions:a,feedback:a.at(-1).feedback},
          b:{accepted:true,actions:b,feedback:b.at(-1).feedback,dispatchRejected:true},startIdentical:true,distinctOutcome:true};
      }
      await retry.press('RETRY','setback');
      for(const action of route.win) await retry.press(tokenFor(game,retry.level,retry.state,action),'recovery');
      const recover=await retry.shot('recovered');
      pacing={frames:[...scenes.slice(0,1),`controlled/${end}`,...mapPaths('deviation',[start,setback,recover])],
        normal:native.rows.filter(r=>r.token!=='NEXT').map(hudFacts),
        deviation:retry.rows.map(hudFacts),normalInputs:route.win.length,
        deviationInputs:route.win.length+route.loss.length+1,recovered:retry.state.status==='cleared'};
    } finally {await retry.close();}
    return { entry:`controlled/${entry}`,scenes,motion,choices,pacing,canonicalInputs:native.rows,
      evidenceNotes:'Independent scripted controls; not autonomous evidence or extra player seats.' };
  } finally {await native.close();}
}
