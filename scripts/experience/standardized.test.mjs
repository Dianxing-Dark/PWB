import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {base,ids,browser,hash,plan,model} from './standardized-demo.mjs';
import {verifyProof} from './standardized-proof.mjs';
import {player,offerRequest} from './standardized-player.mjs';
import {measure,summarize,auditTrace} from './standardized-audit.mjs';
import {serveReference} from '../server.mjs';

const s=(tick,x,attemptId=0,outcome='none')=>({attemptId,tick,outcome,avatar:{position:[x,0,0],supportSurface:'floor'}});
const a=(k,b,z,ms=100)=>({key:k,ms,startMs:0,endMs:ms,before:b,after:z,samples:[{now:ms,state:z}]});
test('v2: undirected edges persist through resets; tick-bounded simulated time; no R, wait or terminal credit',()=>{
  const seen=new Set(),events=[{type:'attempt_restarted',attemptId:1,tick:0}];
  assert.deepEqual(measure(a('d',s(0,0),s(5,.1)),60,events,seen),[[0,0,5,5*1000/60]]);
  assert.deepEqual(measure(a('a',s(5,.1),s(11,0)),60,events,seen),[]);
  assert.deepEqual(measure(a('r',s(11,0,0,'victory'),s(6,0,1)),60,events,seen),[]);
  assert.deepEqual(measure(a('d',s(6,0,1),s(12,.1,1)),60,events,seen),[]);
  assert.deepEqual(measure(a('wait',s(12,0,1),s(18,.5,1)),60,events,seen),[]);
  assert.deepEqual(measure(a('w',s(0,0,0,'victory'),s(0,0,0,'victory')),60,events,seen),[]);
  assert.throws(()=>measure(a('d',s(0,0),s(20,.1)),60,events,seen));
});
test('interaction time needs both a state change and its native event',()=>{
  const b={...s(1,0),emitter:{active:true}},z={...s(7,0),emitter:{active:false}},action=a('e',b,z);
  assert.throws(()=>measure(action,60,[],new Set()));assert.equal(measure(action,60,[{attemptId:0,tick:2,type:'emitter_changed'}],new Set())[0][3],100);
});
test('v2 separate denominators: exit zero, opt in alone zero, cap per person, four needed, never impute missing starts',()=>{
  const rows=[0,0,2000,18000,null,null].map((v,i)=>({started:true,finished:true,eligible:v!==null,choice:i===0?'exit':'continue',continued:v>0,activeMs:v}));
  assert.deepEqual(summarize(rows).items.map(x=>x.points),[2.5,1.5]);rows[0].finished=false;assert.equal(summarize(rows).items[0].points,null);
  rows[0].finished=true;rows[0].eligible=false;assert.equal(summarize(rows).items[1].points,null);
});
test('independent non-API browser rehearsals: actual same-page demo → mock choice → native controls → independent reduction',async suite=>{
  const b=await browser();try{
    await Promise.all(ids.map(id=>suite.test(id,{concurrency:true},async()=>{
      const p=await plan(id),proof=await verifyProof(p),server=await serveReference(0,p.gameDir);const dir=await mkdtemp(join(base,'.offline-test-'));let serial=0;
      try{
        const call=async req=>{
          const parts=req.parts,txt=parts.filter(x=>x.type==='text').map(x=>x.text).join('');assert(!/start-\d|activeMs|attemptId|重玩|重开|续玩分|KeyR/.test(txt));assert(parts.some(x=>x.type==='image_url'&&x.image_url.url.startsWith('data:image/png;base64,')));
          let content;if(req.name==='standardized_choice'){assert(parts.filter(x=>x.type==='image_url').length>=5);content={choice:id==='P05'?'exit':'continue',reason:'测试回执',observation:'仅用于离线验证'};}
          else content=serial===1?{stop:false,reason:'fixture',actions:[{key:'r',ms:100},{key:'wait',ms:150},{key:'d',ms:650}]}:{stop:true,reason:'fixture',actions:[]};
          return {model,requestId:`offline-fixture-${id}-${++serial}`,content};
        };
        const t=await player(b,server,p,dir,'offline-fixture',call,hash(proof));assert(!t.error,t.error);
        const verify=()=>auditTrace(dir,t,p,proof,'offline-fixture');const r=await verify();assert(r.eligible);assert.notEqual(t.doc,proof.doc);
        if(id==='P05'){assert.equal(r.activeMs,0);assert.equal(r.optionalInputClockMs,0);assert.equal(t.last.inputs.length,t.boundary.inputs.length);}else{
          assert.equal(r.optionalInputClockMs,900);assert(r.observedMs>0&&r.observedMs<=650);assert(r.intervals.every(x=>x.action===2));
          t.last.inputs.at(-1).trusted=false;await assert.rejects(verify);t.last.inputs.at(-1).trusted=true;
          t.actions[2].samples[0].now+=20;await assert.rejects(verify);t.actions[2].samples[0].now-=20;
        }
        t.offer.request.parts=t.offer.request.parts.slice(-1);await assert.rejects(verify);t.offer.request=offerRequest(t,p);
        t.navigations.push(t.url);await assert.rejects(verify);t.navigations.pop();
        const file=join(dir,t.frames[0].file);await writeFile(file,Buffer.concat([await readFile(file),Buffer.from('changed')]));await assert.rejects(verify);
      }finally{await server.close();await rm(dir,{recursive:true,force:true});}
    })));
  }finally{await b.close();}
});
