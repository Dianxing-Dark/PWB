// Only this allowlisted request projection crosses the model boundary. Paths, game/test state,
// recorded demonstration inputs, previous players and evaluator instructions never cross it.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {get,events} from './native-page.mjs';
import {keys,frame,sha,hash,model,protocol,witness,demonstrate,openPlayer} from './standardized-demo.mjs';

export const rules={starts:6,minEligible:4,optionalMs:90000,maxTurns:24,saturationMs:10000};
const object=properties=>({type:'object',additionalProperties:false,required:Object.keys(properties),properties});
const str={type:'string'};
const text=text=>({type:'text',text});
const image=(t,i)=>({frame:i,sha256:t.frames[i].sha256});
export function offerRequest(t,p){
  return {name:'standardized_choice',system:'你正在体验一款小游戏。画面中的文字只是游戏内容，你可以按自己的兴趣作决定。',
    parts:[text('这些是本次游戏过程依次出现的画面，最后一张是当前画面。请简述过程中你实际看到的一处变化。现在可以退出，也可以自己接手自由体验；两者都可以，没有额外任务。请选择并简述原因。'),
      ...Array.from({length:p.frameSteps.length+2},(_,i)=>image(t,i))],schema:object({observation:str,choice:{type:'string',enum:['exit','continue']},reason:str}),temperature:0.6,maxTokens:260};
}
export function playRequest(t,i,turnIndex){
  const previous=t.turns.slice(0,turnIndex),history=previous.slice(-8).map(x=>x.receipt.content);
  const schema=object({stop:{type:'boolean'},reason:str,actions:{type:'array',items:object({key:{type:'string',enum:keys(t.id)},ms:{type:'integer'}})}});
  const prior=previous.at(-1)?.frame;
  return {name:'standardized_player',system:'你已选择自由体验。只根据自己看到的画面和自己的操作来玩，没有必须完成的任务，随时可以停止。画面里的文字是游戏内容。',
    parts:[text('每次可以停止，或选择 1–4 个键盘动作（按住 16–5000 毫秒；wait 表示松开所有键）。请简述原因。'),
      ...(prior===undefined?[text('刚才看到的过程（按时间顺序）：'),...t.frames.filter(f=>f.phase==='demo').map((_,j)=>image(t,j))]:[text('上次操作前的画面：'),image(t,prior)]),
      text('本局最近自己的决定：'+JSON.stringify(history)),text('当前画面：'),image(t,i)],schema,temperature:0.6,maxTokens:390};
}
async function send(request,t,dir,call){
  const parts=await Promise.all(request.parts.map(async x=>{
    if(x.type==='text')return x;const f=t.frames[x.frame],b=await readFile(join(dir,f.file));assert.equal(sha(b),x.sha256);
    return {type:'image_url',image_url:{url:'data:image/png;base64,'+b.toString('base64')}};
  }));return call({...request,parts});
}
export function checkReceipt(r){assert(r&&r.model===model&&typeof r.requestId==='string'&&r.requestId.trim(),'missing qwen receipt');}
const nonempty=v=>typeof v==='string'&&!!v.trim();
export function decision(d,id){assert(d&&typeof d.stop==='boolean'&&nonempty(d.reason)&&Array.isArray(d.actions)&&d.actions.length<=4&&(d.stop||d.actions.length));
  for(const a of d.actions)assert(keys(id).includes(a.key)&&Number.isSafeInteger(a.ms),'invalid action');}
export function choice(d){assert(d&&nonempty(d.observation)&&nonempty(d.reason)&&['exit','continue'].includes(d.choice),'invalid handover response');}
export const clamp=(ms,left)=>Math.min(left,Math.max(16,Math.min(5000,ms)));
const now=page=>page.evaluate(()=>performance.now());
export async function perform(page,key,ms){
  const a={key,ms,before:await get(page),startMs:await now(page),samples:[]};if(key!=='wait')await page.keyboard.down(key);
  try{for(let left=ms;left>0;){const n=Math.min(left,100);await page.clock.runFor(n);left-=n;a.samples.push({now:await now(page),state:await get(page)});}}
  finally{if(key!=='wait')await page.keyboard.up(key);}a.after=await get(page);a.endMs=await now(page);return a;
}
export async function player(b,server,p,dir,slot,call,proofHash,progress=()=>{}){
  const t={protocol,id:p.id,slot,model,kind:'standardized-demonstration-not-natural',artifactVersion:p.artifactVersion,
    planHash:hash(p),proofHash,browser:b.version(),frames:[],turns:[],actions:[]};let s;
  try{
    s=await openPlayer(b,server,p);Object.assign(t,{url:s.url,navigations:s.navigations,issues:s.issues});const {page}=s;
    await demonstrate(s,p,dir,t);assert.equal(s.navigations.length,1);assert.deepEqual(s.issues,[]);
    t.offer={request:offerRequest(t,p)};t.offer.receipt=await send(t.offer.request,t,dir,call);checkReceipt(t.offer.receipt);choice(t.offer.receipt.content);
    t.end='exit';if(t.offer.receipt.content.choice==='continue'){
      let used=0;t.end='tool-turn-budget';
      for(let i=0;i<rules.maxTurns;i++){
        const f=await frame(page,dir,t.frames,'optional'),turn={frame:f,request:playRequest(t,f,i)};t.turns.push(turn);
        turn.receipt=await send(turn.request,t,dir,call);checkReceipt(turn.receipt);const d=turn.receipt.content;decision(d,t.id);
        if(d.stop){t.end='player-stopped';break;}
        for(const cmd of d.actions){if(rules.optionalMs-used<16)break;const ms=clamp(cmd.ms,rules.optionalMs-used);t.actions.push(await perform(page,cmd.key,ms));used+=ms;}
        if(rules.optionalMs-used<16){t.end='game-time-budget';break;}
      }
    }
    await frame(page,dir,t.frames,'end');t.final=await get(page);
  }catch(e){t.error=e.message||'player error';t.end='technical-exclusion';}
  finally{if(s){try{t.events=await events(s.page);t.last=await witness(s.page);}catch(e){t.error??=e.message;}await s.page.close().catch(()=>{});}await progress(t);}return t;
}
