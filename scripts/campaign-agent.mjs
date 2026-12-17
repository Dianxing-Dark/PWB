import { join } from 'node:path';
import { p04Image } from './p04-model.mjs';
import { actionsFor, observationKey, openSeat } from './campaign-native.mjs';

const object = properties => ({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const planSchema = object({ actions:{type:'array',items:{type:'string'}}, reason:{type:'string'} });
const continueSchema = object({ choice:{type:'string',enum:['exit','continue']} });
const prompt = 'You are the player, not a judge. Play from the screenshot and onscreen instructions only. Do not assume unseen parts of a map. Submit an ordered list of real input tokens; your next screenshot will show their effects. You may stop. Plan explicitly from the current board or ledger. No code, external information, or state inspection.';
const note = text => ({type:'text',text});
const frameAt = (out,file) => p04Image(join(out,file));

export function diagnose(rows) {
  const last=rows.at(-1)?.after;
  const clears=rows.filter(r=>r.events.some(e=>e.type==='sector_cleared'));
  const retries=rows.filter(r=>r.token==='RETRY').length;
  const setbacks=rows.filter(r=>r.events.some(e=>['action_blocked','sector_failed','exit_denied'].includes(e.type))).length;
  const highestSector=Math.max(1,...rows.map(r=>r.after.sector));
  const progress = Math.max(0,...rows.filter(r=>r.after.sector===highestSector).map(r=>{
    const s=r.after;
    return s.markers?.length || s.docked || s.targetProgress || (s.routes ? s.routes.reduce((a,b)=>a+b.length-1,0) : 0) || Number(s.recruited===true);
  }));
  return {clears:clears.length,highestSector,progress,retries,setbacks,inputs:rows.length,finish:last?.status==='cleared'&&last.sector===3};
}

export function activeOptionalTurns(rows, floorRows = []) {
  const visited = new Set();
  const label = row => [row.before.sector, ...[observationKey(row.before), observationKey(row.after)].sort()].join('/');
  for(const row of floorRows) if(row.before.attempt===row.after.attempt) visited.add(label(row));
  let count=0;
  for(const row of rows){
    if(row.before.attempt!==row.after.attempt || ['wait','route1','route2','undo'].includes(row.action)) continue;
    if(observationKey(row.before)===observationKey(row.after) || row.after.status==='failed') continue;
    const key=label(row);
    if(!visited.has(key)){visited.add(key);count++;}
  }
  return count;
}

export async function playSeat({browser,url,game,out,model,seatId='seat-01',batches=14,actionBudget=144,optionalBatches=2,learning=true,generated=false,leadIn=null}) {
  const seat=await openSeat(browser,url,game,out,{generated});
  const receipts=[], limits={batches,actionBudget,optionalBatches};
  let continuation=null, learningEvidence=null, failure=null;
  const label = actionsFor(game).join(', ');
  const batchSize = game.family==='survey' ? 6 : game.family==='network' ? 14 : game.family==='operations' ? 10 : 12;
  const get = async (name, text, file, schema) => {
    const result=await model({name,system:prompt+' Return concise JSON; use at most 30 words in reason.',parts:[note(text),await frameAt(out,file)],schema,maxTokens:1000,temperature:0.2});
    receipts.push({name,frame:file,...result}); return result.content;
  };
  async function segment(phase,maxBatches,budget) {
    const begin=seat.rows.length;
    let feedback='No previous command.', planCount=0, reason='batch_budget';
    const memory=[];
    for(let i=0; i<maxBatches && seat.rows.length-begin<budget;i++){
      const shot=await seat.shot(`${phase}-observation`);
      const rules = phase==='adjustment' ? 'Try an independently revised strategy on sector 1, from the exact same reset. Your own first attempt summary: '+JSON.stringify(diagnose(seat.rows.filter(r=>r.phase==='free'&&r.before.sector===1)))+'. No external solution is provided.' : '';
      const p=await get('campaign_input',`Game ${game.title}. ${game.rule}\nAllowed tokens: ${label}, RETRY to reset current sector, STOP to end. ${game.family==='network'?'1/2 selects the route; A-H appends that node, UNDO removes the last node, GO submits both routes.':game.family==='operations'?'Numbers correspond to the buttons currently shown. Their order is fixed, but availability and numbers on the ledger change.':'U/D/L/R are directions, W waits one turn; E if listed uses the pulse.'}\n${rules}\n${feedback}\nYour own recent notes (may be wrong): ${memory.slice(-3).join(' / ')}.\nChoose at most ${batchSize} tokens. Use reason for a brief strategy or memory note. Batches stop at a clear, failure or first rejected input. The runner advances after a completed sector during ordinary play.`,shot,planSchema);
      planCount++;
      if (!Array.isArray(p?.actions) || typeof p.reason!=='string') throw new Error('invalid model action plan');
      memory.push(p.reason.slice(0,350));
      const plan=p.actions.slice(0,batchSize).map(x=>typeof x==='string'?x.trim().toUpperCase():'');
      if(!plan.length){reason='empty_plan';break;}
      let stop=false;
      const feedbackRows=[];
      for(const token of plan){
        if(token==='STOP'){reason='voluntary_stop';stop=true;break;}
        if(![...actionsFor(game),'RETRY'].includes(token)){feedbackRows.push(`Invalid token: ${token}`);break;}
        const prev=seat.snapshot();
        if(phase==='free'&&prev.sector===1&&prev.attempt===0&&token==='RETRY') await seat.shot('free-baseline-end');
        if(prev.state.status==='failed' && token!=='RETRY'){feedbackRows.push('The sector failed. RETRY is available.');break;}
        const row=await seat.press(token,phase);
        if(seat.frames.filter(f=>f.kind==='free-step').length<9 && phase==='free') await seat.shot('free-step');
        feedbackRows.push(`${row.token}: ${row.feedback}`);
        if(row.after.status==='cleared'){
          await seat.shot(`${phase}-clear`);
          if(row.after.sector===3 || phase==='adjustment' || phase==='replication'){reason='cleared';stop=true;}
          else await seat.press('NEXT',phase);
          break;
        }
        if(row.after.status==='failed' || row.events.some(e=>['action_blocked','exit_denied'].includes(e.type))) break;
        if(seat.rows.length-begin>=budget){reason='input_budget';stop=true;break;}
      }
      if(phase==='free'&&seat.snapshot().sector===1&&seat.snapshot().attempt===0&&feedbackRows.length) await seat.shot('free-baseline-end');
      feedback='Observed public feedback for your last inputs:\n'+feedbackRows.join('\n');
      if(stop)break;
    }
    return {reason,planCount,start:begin,end:seat.rows.length};
  }
  let free=null;
  try {
    if(leadIn){
      for(const [i,actions] of leadIn.entries()){
        for(const token of actions) await seat.press(token,'standardized_lead_in');
        if(seat.state.status!=='cleared') throw new Error('Standardized lead-in did not clear its sector');
        if(i<leadIn.length-1) await seat.press('NEXT','standardized_lead_in');
      }
    } else free=await segment('free',batches,actionBudget);
    const won=seat.snapshot().sector===3&&seat.state.status==='cleared';
    if(won){
      const choiceFrame=await seat.shot('continuation-choice');
      const introduction=leadIn?'A standardized demonstration brought the game to its ending. You did not play those turns. You are now the player. ':'This session has reached Campaign complete. ';
      const answer=await get('campaign_continuation',`${introduction}You may end here or continue playing the same game. Neither option is required; make your own choice. Return exit or continue.`,choiceFrame,continueSchema);
      if(['exit','continue'].includes(answer?.choice)){
        continuation={choice:answer.choice,frame:choiceFrame,activeTurns:0,restarted:false,audited:answer.choice==='exit'};
        if(answer.choice==='continue'){
          await seat.press('NEXT','optional'); continuation.restarted=seat.snapshot().sector===1;
          await segment('optional',optionalBatches,24);
          continuation.activeTurns=activeOptionalTurns(seat.rows.filter(r=>r.phase==='optional'));
          continuation.audited=true;
        }
      }
    }
    const first=seat.rows.filter(r=>r.phase==='free'&&r.before.sector===1&&r.token!=='NEXT');
    if (learning && first.length>=2) {
      const adjustment=await openSeat(browser,url,game,join(out,'learning'),{generated});
      try {
        const image=await adjustment.shot('adjustment-entry');
        const previous=first.map(r=>r.token).slice(0,40);
        const result=await model({name:'campaign_adjustment',system:prompt,parts:[note(`You just attempted sector 1 of ${game.title}. Starting again from exactly the same entry. ${game.rule}\nHere are your own earlier input tokens: ${previous.join(' ')}. Your observed results: ${JSON.stringify(diagnose(first))}. Based on that attempt, choose a revised approach without outside help. Try to reach the same objective with fewer setbacks/inputs or achieve a deeper milestone. Allowed: ${label}; no resets (and no sector advance). Give up to 38 actual tokens.`),await frameAt(join(out,'learning'),image)],schema:planSchema,maxTokens:640,temperature:0.2});
        receipts.push({name:'campaign_adjustment',frame:`learning/${image}`,...result});
        const tokens=Array.isArray(result.content?.actions) ? result.content.actions.slice(0,38).filter(t=>typeof t==='string').map(t=>t.trim().toUpperCase()) : [];
        const actions=[];
        for (const token of tokens){
          if(!actionsFor(game).includes(token)||adjustment.state.status!=='active') break;
          actions.push(token);await adjustment.press(token,'adjustment');
        }
        const adjustedFrame=await adjustment.shot('adjustment-result');
        if(actions.length){
          const replication=await openSeat(browser,url,game,join(out,'replication'),{generated});
          try {
            const replayStart=await replication.shot('replication-entry');
            for(const token of actions) await replication.press(token,'replication');
            const replayEnd=await replication.shot('replication-result');
            const comparable=first.filter(r=>r.before.attempt===0&&r.token!=='RETRY');
            learningEvidence={ baseline:diagnose(comparable), adjusted:diagnose(adjustment.rows), replication:diagnose(replication.rows),
              baselineInputs:comparable, adjustedInputs:adjustment.rows, replayInputs:replication.rows,
              adjustmentFrame:`learning/${adjustedFrame}`, replayFrames:[`replication/${replayStart}`,`replication/${replayEnd}`], baselineFrames:seat.frames.filter(f=>f.sector===1&&f.attempt===0).slice(0,10),
              startIdentical:JSON.stringify(adjustment.rows[0].before)===JSON.stringify(comparable[0]?.before),
              reproduced:JSON.stringify(adjustment.rows.map(r=>[r.after,r.events]))===JSON.stringify(replication.rows.map(r=>[r.after,r.events])) };
          } finally {await replication.close();}
        }
      } finally {await adjustment.close();}
    }
  } catch(e){failure=e.message;}
  finally{await seat.close();}
  const freeRows=seat.rows.filter(r=>r.phase==='free');
  const firstClear=freeRows.some(r=>r.after.sector===3&&r.events.some(e=>e.type==='sector_cleared'));
  const opportunityReached=Boolean(leadIn)&&seat.rows.some(r=>r.phase==='standardized_lead_in'&&r.after.sector===3&&r.events.some(e=>e.type==='sector_cleared'));
  return {seatId,limits,free,firstClear,opportunityReached,continuation,learning:learningEvidence,summary:diagnose(freeRows),error:failure,
    timeOrigin:seat.signature,rows:seat.rows,frames:seat.frames,receipts};
}
