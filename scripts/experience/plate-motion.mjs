// Pick an auditable physical action, not the first six unequal PNGs of a HUD timer.
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';

export const plateMotionProtocol='native-gate-crossing-1';
export function crossingWindow(e,trace,route){
  if(trace.id!==e.id||trace.artifactVersion!==e.artifactVersion)return [];
  const r=trace.rounds.find(r=>r.caseId==='finish'&&r.kind==='standard'&&r.verified&&!r.issue);
  if(!r)return [];
  const opened=r.events.find(x=>x.attemptId===r.winningAttempt&&x.type==='door_state_changed'&&x.data.passable);
  if(!opened)return [];
  const {axis,position,direction}=route.gatePlane;
  const frames=e.frames.flatMap((f,i)=>{
    if(f.kind!=='motion'||f.series!=='gate-traverse'||f.caseId!==r.caseId||f.attemptId!==r.winningAttempt)return [];
    const points=r.crossing.filter(s=>s.tick===f.tick).map(s=>s.position),p=points[0];
    const bound=trace.frames.some(g=>equal(g,f))&&p?.length===3&&p.every(Number.isFinite)&&points.every(q=>equal(q,p));
    return [{frame:'F'+String(i+1).padStart(3,'0'),tick:f.tick,position:bound?p:null,sha256:f.sha256}];
  });
  for(let size=6;size>=4;size--)for(let i=0;i+size<=frames.length;i++){
    const s=frames.slice(i,i+size),a=s[0],z=s.at(-1);
    if(!s.every(x=>x.position&&Number.isSafeInteger(x.tick)&&/^[a-f0-9]{64}$/.test(x.sha256))||a.tick<opened.tick)continue;
    if((a.position[axis]-position)*direction>0||(z.position[axis]-position)*direction<=0)continue;
    if(!s.slice(1).every((x,j)=>{const dt=x.tick-s[j].tick,d=x.position.map((v,k)=>v-s[j].position[k]);
      return dt>=1&&dt<=6&&d[axis]*direction>0&&Math.hypot(...d)<=route.maxStep*dt+.001;}))continue;
    if(!r.inputs.some((k,j)=>{const up=r.inputs[j+1];return k.trusted&&k.type==='keydown'&&/^Key[WASD]$/.test(k.code)&&k.tick<=a.tick&&
      k.attemptId===r.winningAttempt&&up?.trusted&&up.type==='keyup'&&up.code===k.code&&up.attemptId===k.attemptId&&up.tick>=z.tick;}))continue;
    return s;
  }return [];
}
export async function plateWitness(e){
  const witness={protocol:plateMotionProtocol,samples:[]};
  try{
    const route=JSON.parse(await readFile(new URL(`../../baselines/${e.id.toLowerCase()}/codex-001/replay.json`,import.meta.url)));
    const samples=crossingWindow(e,JSON.parse(await readFile(e.routeTracePath)),route);
    if(!samples.length)throw Error('no continuous gate crossing matched to a native key hold');
    for(const s of samples){const f=e.frames[Number(s.frame.slice(1))-1];if(createHash('sha256').update(await readFile(f.file)).digest('hex')!==s.sha256)throw Error('crossing screenshot hash mismatch');}
    witness.samples=samples;
  }catch(err){witness.missing=err.message;}
  return witness;
}
