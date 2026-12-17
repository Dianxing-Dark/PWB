import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { byId } from '../campaign/games.mjs';
import { activeOptionalTurns, playSeat } from './campaign-agent.mjs';
import { startBrowser } from './browser-evaluation.mjs';
import { fixtures } from './campaign-fixtures.mjs';
import { serveReference } from './server.mjs';
import { advance, initial } from '../campaign/engine.mjs';
import { tokenFor } from './campaign-native.mjs';
import { rubricItems, scoreCampaign, scoreMatchedOpportunity } from './campaign-score.mjs';

const game=byId.G03, card={gate:'Must clear all three stages.'};
const valid={status:'pass',durability:{status:'verified',samePage:true,elapsedMs:601000,targetCycles:10,normal:12,primary:10,secondary:11}};
const judgments=Object.fromEntries(rubricItems.slice(0,6).map(([id])=>[id,{level:4,reason:'fixture only'}]));
const seat=(i,choice,activeTurns=0,extra={})=>({seatId:`seat-${i}`,firstClear:true,
  continuation:{choice,activeTurns,restarted:choice==='continue',audited:true,...extra}});

test('preserves all legacy weights and dimensions; complete evidence can produce 100',()=>{
  const seats=Array.from({length:6},(_,i)=>seat(i,'continue',11));
  const r=scoreCampaign({game,card,qualified:valid,judgments,seats});
  assert.equal(r.items.length,11);
  assert.deepEqual(r.dimensions.map(d=>d.max),[30,40,30]);
  assert.equal(r.score,100);
  assert.deepEqual(r.interval,[100,100]);
});
test('no implicit zeroes, no failed join, no conflating ineligible with exits',()=>{
  const seats=[seat(1,'exit'),seat(2,'continue',10),seat(3,'continue',5),seat(4,'continue',0,{audited:false}),{seatId:'nonfinisher',firstClear:false}];
  const r=scoreCampaign({game,card,qualified:valid,judgments,seats});
  assert.equal(r.score,null);assert.deepEqual(r.interval,[90,100]);
  assert.deepEqual([r.cohort.wins,r.cohort.eligible,r.cohort.continued],[4,3,2]);
  seats.push(seat(6,'exit'));
  const s=scoreCampaign({game,card,qualified:valid,judgments,seats});
  assert.equal(s.items.find(i=>i.id==='continuation').points,2.5);
  assert.equal(s.items.find(i=>i.id==='activity').points,1.88);
  assert.equal(scoreCampaign({game,card,qualified:{...valid,status:'fail'},judgments,seats}).interval,null);
});
test('partial durability cannot count as ten minutes; recovery types cap independently',()=>{
  const r=scoreCampaign({game,card,qualified:{...valid,durability:{...valid.durability,status:'partial',elapsedMs:500,primary:20,secondary:0}},judgments});
  assert.equal(r.items.find(i=>i.id==='stability').points,null);
  assert.equal(r.items.find(i=>i.id==='recovery').points,2.5);
});
test('standardized opportunity produces a separate total without treating demonstration as blind completion',()=>{
  const args={game,card,qualified:valid,judgments,seats:[{seatId:'free-1',firstClear:false}]};
  const scripted=[seat(1,'exit'),seat(2,'exit'),seat(3,'continue',4),seat(4,'continue',10)].map(s=>
    ({...s,firstClear:false,opportunityReached:true}));
  const ordinary=scoreCampaign(args);
  const alternative=scoreMatchedOpportunity(args,scripted);
  assert.equal(ordinary.score,null);
  assert.deepEqual(ordinary.interval,[90,100]);
  assert.equal(alternative.score,94.25);
  assert.equal(alternative.cohort.reached,4);
  assert.equal(alternative.cohort.wins,undefined);
  assert.deepEqual(alternative.items.slice(0,9),ordinary.items.slice(0,9));
});
test('activity excludes waits, undo, retries and undirected repeated transitions',()=>{
  function row(a,b,action='right',attempt=0,extra={}){return {before:{at:a,sector:1,attempt},after:{at:b,sector:1,attempt,...extra},action};}
  const run=[row(1,2),row(2,1,'left'),row(1,1,'wait'),row(1,3,'undo'),row(1,4,'RETRY',0,{attempt:1}),row(1,5,'right',0,{status:'failed'}),row(1,2,'right',1),row(2,3)];
  assert.equal(activeOptionalTurns(run),2);
});

test('browser runner reaches, logs, and audits continuation, independent replay and matched opportunity', {timeout:60000}, async()=>{
  const g=byId.G09, {browser,base}=await startBrowser(), server=await serveReference(0,'campaign');
  const batches=g.stages.map((_,i)=>{
    const {level,win}=fixtures(g,i);
    let state=initial(g,level);
    return win.map(action=>{
      const token=tokenFor(g,level,state,action);
      state=advance(g,level,state,action).state;
      return token;
    });
  });
  let next=0;
  // Offline stand-in to exercise browser and evidence semantics. Never emit as a model result.
  const model=async({name,parts})=>{
    assert.equal(parts.filter(p=>p.type==='image_url').length,1);
    return {model:'test-fixture',requestId:null,usage:null,content:name==='campaign_continuation'?{choice:'continue'}:
      {actions:name==='campaign_adjustment'?batches[0]:batches[next++]??['C'],reason:'offline test'}};
  };
  try {
    const s=await playSeat({browser,url:`${server.url}?game=${g.id}`,game:g,out:join(base,'mock-seat'),model,batches:5,optionalBatches:1});
    assert.equal(s.error,null);
    assert.equal(s.firstClear,true);
    assert.deepEqual([s.continuation.choice,s.continuation.restarted,s.continuation.audited,s.continuation.activeTurns],['continue',true,true,1]);
    assert(s.rows.every(r=>r.input.trusted));
    assert(s.learning.startIdentical&&s.learning.reproduced);
    const matched=await playSeat({browser,url:`${server.url}?game=${g.id}`,game:g,out:join(base,'mock-takeover'),model,
      batches:5,optionalBatches:1,learning:false,leadIn:batches});
    assert.equal(matched.error,null);
    assert.equal(matched.opportunityReached,true);
    assert.equal(matched.firstClear,false);
    assert(matched.rows.some(r=>r.phase==='standardized_lead_in'));
    assert(!matched.rows.some(r=>r.phase==='free'));
    assert.equal(matched.continuation.audited,true);
  } finally { await browser.close(); await server.close(); }
});
