import assert from 'node:assert/strict';
import {isDeepStrictEqual as equal} from 'node:util';
import {keys,hash,geometry,checkDemo,model,protocol} from './standardized-demo.mjs';
import {checkDocument,verifyFrames} from './standardized-proof.mjs';
import {rules,checkReceipt,choice,decision,offerRequest,playRequest,clamp} from './standardized-player.mjs';

const signature=s=>[s.plates,s.door?.unlocked,s.doors,s.inventory,s.emitter?.active,s.worker?.rescued,s.traversedBranch];
// Reconstruct every <=100 ms slice from its two real observations. The edge ledger is
// shared across this player's voluntary holds (including retries), never between players.
export function measure(a,hz,events,seen){
  assert(Number.isSafeInteger(a.ms)&&a.ms>=16&&a.ms<=5000);assert.equal(a.endMs-a.startMs,a.ms);
  assert.equal(a.samples.length,Math.ceil(a.ms/100));let prev=a.before,elapsed=0;const intervals=[];
  for(const {now,state:s} of a.samples){const n=Math.min(100,a.ms-elapsed);elapsed+=n;assert.equal(now,a.startMs+elapsed);
    assert(Number.isSafeInteger(s.tick)&&s.tick>=0&&['none','victory','failure'].includes(s.outcome));
    if(s.attemptId!==prev.attemptId){assert(a.key==='r'&&s.attemptId===prev.attemptId+1&&s.tick<=Math.ceil(n*hz/1000)+1&&events.some(e=>e.type==='attempt_restarted'&&e.attemptId===s.attemptId&&e.tick===0));}
    else{const dt=s.tick-prev.tick;assert(dt>=0&&dt<=Math.ceil(n*hz/1000)+1);
      if(dt>0&&prev.outcome==='none'){
        let engaged=false;
        if(['w','a','s','d'].includes(a.key))for(const who of ['avatar','box']){
          const p=prev[who]?.position,q=s[who]?.position;if(!p||!q||Math.hypot(p[0]-q[0],p[2]-q[2])<.025)continue;
          const cell=(st,pos)=>[st[who].supportSurface,Math.round(pos[0]*20),Math.round(pos[2]*20)].join(':');
          const edge=who+'/'+[cell(prev,p),cell(s,q)].sort().join('/');if(!seen.has(edge)){seen.add(edge);engaged=true;}
        }else if(a.key==='e'&&!equal(signature(prev),signature(s))){
          assert(events.some(e=>e.attemptId===s.attemptId&&(e.tick>prev.tick||(prev===a.before&&e.tick===prev.tick))&&e.tick<=s.tick&&['inventory_changed','door_state_changed','emitter_changed','rescue_changed'].includes(e.type)),'unwitnessed interaction');engaged=true;
        }
        if(engaged)intervals.push([s.attemptId,prev.tick,s.tick,Math.min(n,dt*1000/hz)]);
      }
    }prev=s;
  }
  assert.deepEqual(a.after,prev);return intervals;
}
export function summarize(sampleRows){
  assert.equal(sampleRows.length,rules.starts);const valid=sampleRows.filter(s=>s.eligible),n=valid.length;
  const started=sampleRows.filter(s=>s.started).length,complete=started===rules.starts&&sampleRows.every(s=>s.finished);
  const enough=complete&&n>=rules.minEligible,continued=valid.filter(s=>s.continued).length;
  const cappedMs=valid.reduce((sum,s)=>sum+Math.min(s.activeMs,rules.saturationMs),0);
  return {group:protocol,registered:rules.starts,started,complete,valid:n,chosenContinue:valid.filter(s=>s.choice==='continue').length,
    exits:valid.filter(s=>s.choice==='exit').length,continued,cappedMs,status:enough?'measured':'unknown',
    items:[{id:'standardized-optional-continuation',numerator:continued,denominator:n,weight:5,points:enough?5*continued/n:null},
      {id:'standardized-optional-active-time',numerator:cappedMs,denominator:n*rules.saturationMs,weight:5,points:enough?5*cappedMs/(n*rules.saturationMs):null}]};
}
export async function auditTrace(dir,t,p,proof,slot){
  assert.equal(t.protocol,protocol);assert.equal(t.model,model);assert.equal(t.kind,'standardized-demonstration-not-natural');assert.equal(t.id,p.id);assert.equal(t.slot,slot);
  assert.equal(t.planHash,hash(p));assert.equal(t.artifactVersion,p.artifactVersion);assert.equal(t.proofHash,hash(proof));assert(t.doc!==proof.doc&&t.browser===proof.browser);
  const u=new URL(t.url);assert.equal(u.hostname,'127.0.0.1');assert.equal(u.pathname+u.search,p.urlPath);
  assert(!t.error,t.error);checkDocument(t);checkDemo(p,t);await verifyFrames(dir,t);
  const nd=p.frameSteps.length+2;assert.equal(t.frames.length,nd+t.turns.length+1);assert(t.frames.every(f=>f.doc===t.doc));
  assert.deepEqual(t.offer.request,offerRequest(t,p));checkReceipt(t.offer.receipt);const d=t.offer.receipt.content;choice(d);
  const requestIds=[t.offer.receipt.requestId],seen=new Set(),suffix=t.last.inputs.slice(t.boundary.inputs.length),intervals=[];
  let clock=t.boundary.now,state=t.victory,ai=0,ki=0,used=0,end='exit';
  if(d.choice==='exit')assert(!t.turns.length);
  else{
    assert(t.turns.length>0&&t.turns.length<=rules.maxTurns);end='tool-turn-budget';
    for(const [i,tr] of t.turns.entries()){
      assert.equal(tr.frame,nd+i);const f=t.frames[tr.frame];assert.equal(f.phase,'optional');assert.deepEqual(f.state,geometry(state));assert.equal(f.now,clock);
      assert.deepEqual(tr.request,playRequest(t,tr.frame,i));checkReceipt(tr.receipt);requestIds.push(tr.receipt.requestId);const dec=tr.receipt.content;decision(dec,t.id);
      if(dec.stop){assert.equal(i,t.turns.length-1);end='player-stopped';break;}
      for(const cmd of dec.actions){if(rules.optionalMs-used<16)break;const a=t.actions[ai++];assert(keys(t.id).includes(a.key)&&cmd.key===a.key);
        assert.equal(a.ms,clamp(cmd.ms,rules.optionalMs-used));assert.equal(a.startMs,clock);assert.deepEqual(a.before,state);
        if(a.key!=='wait')for(const [type,st,ms] of [['keydown',a.before,clock],['keyup',a.after,a.endMs]]){
          assert.deepEqual(suffix[ki++],{type,code:'Key'+a.key.toUpperCase(),trusted:true,attemptId:st.attemptId,tick:st.tick,ms});}
        intervals.push(...measure(a,p.hz,t.events,seen).map(x=>({action:ai-1,interval:x})));
        clock=a.endMs;state=a.after;used+=a.ms;
      }
      if(rules.optionalMs-used<16){assert.equal(i,t.turns.length-1);end='game-time-budget';break;}
    }
    if(end==='tool-turn-budget')assert.equal(t.turns.length,rules.maxTurns,'truncated optional phase');
  }
  assert.equal(ai,t.actions.length);assert.equal(ki,suffix.length);assert.deepEqual(t.final,state);assert.equal(end,t.end);assert.equal(t.last.now,clock);
  const f=t.frames.at(-1);assert.equal(f.phase,'end');assert.deepEqual(f.state,geometry(state));assert.equal(f.now,clock);
  assert.equal(new Set(requestIds).size,requestIds.length);const active=intervals.reduce((sum,x)=>sum+x.interval[3],0);
  const eligible=end!=='tool-turn-budget'||active>=rules.saturationMs;
  return {slot,started:true,finished:true,doc:t.doc,requestIds,choice:d.choice,observation:d.observation,eligible,continued:eligible&&active>0,
    activeMs:eligible?active:null,observedMs:active,optionalInputClockMs:used,intervals,end,exclusion:eligible?null:'turn limit before 10 s of effective play'};
}
