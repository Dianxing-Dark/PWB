// Offline: node --test scripts/experience/judge.test.mjs
import {test, before, after, mock} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, basename} from 'node:path';
import {PNG} from 'pngjs';
import {judgePacket, main, motionProtocol} from './judge.mjs';

const ids = ['first-impression','art-coherence','motion-quality','decisions-control','pacing-challenge','learning-variation'];
const version = 'SECRET-BUILD-LABEL', secret = 'not-for-the-judge';
let dir;
const file = i => join(dir,`${version}-shot-${i}.png`);
before(async () => {
  mock.method(globalThis,'fetch',() => assert.fail('Network forbidden in this suite'));
  dir = await mkdtemp(join(tmpdir(),'pwb-judge-'));
  for (let i=0;i<24;i++) {
    const png = new PNG({width:2,height:2});
    png.data.fill(i); for (let p=3;p<png.data.length;p+=4) png.data[p]=255;
    await writeFile(file(i), PNG.sync.write(png));
  }
});
after(async () => { mock.restoreAll(); if (dir) await rm(dir,{recursive:true,force:true}); });

function packet(id='P05') {
  return {id, artifactVersion:version, frames:[], notes:[`${secret}: /private/${version}/run.log`]};
}
function frame(i,kind,phase=kind,extra={}) { return {file:file(i),kind,phase,...extra}; }
function rich(id='P05') {
  const p = packet(id);
  p.frames = [frame(0,'entry'),frame(1,'scene','arrival'),frame(2,'scene','exit'),
    ...Array.from({length:9},(_,i) => frame(i+3,'motion',`${secret}${i}`,{series:dir,tick:i*4})),
    ...['left','right','normal','recovery','baseline','adjusted','repeated'].map((s,i) => frame(i+12,'contrast',s))];
  p.pairEvidence = {source:'model',
    choice:[{frame:'F013',action:'approached lower lock',outcome:'lower exit opened'},
      {phase:'right',action:'approached upper lock',outcome:'upper exit opened'}],
    pacing:[{phase:'normal',action:'pressed E immediately',outcome:'opened on first try',durationTicks:10},
      {phase:'recovery',action:'returned for key',outcome:'opened after backtracking',startTick:22,endTick:80}]};
  const run = (source,elapsed,act) => ({source,metrics:{exitTick:elapsed,rejectedInputs:0},
    trace:[{tick:1,action:act,outcome:'collected matching key',durationTicks:4},
      {tick:8,action:'E',outcome:'lock opened'}]});
  p.strategy = {validComparison:true,detail:'Identical entry and key layout; the player changed route after the first attempt.',
    baseline:run('model',50,'turned back'),adjusted:run('model',30,'turned left'),repeated:run('replay',30,'turned left')};
  return p;
}
const refsOf = q => q.schema.properties.frames.items.enum;
test('v2 uses per-game anchors and both outcome frames; P04 sidecar accepts dense motion only',async()=>{
  const anchors=[];for(const id of ['P01','P02','P05','P06']){
    const p=rich(id);p.coreProtocol='playthrough-core-2';const calls=[];
    p.pairEvidence.choice[0].contextFrame='F015';p.pairEvidence.choice[1].contextFrame='F016';
    const j=await judgePacket(p,{callModel:async q=>{const req=JSON.parse(q.parts[0].text);calls.push(req);const g=grade(q);
      if(req.item==='decisions-control')g.content.frames=['F015','F016'];return g;},isolateInvalidGrades:true});
    assert.equal(j.items[3].level,null);assert.ok(j.requests[3].validationFailure);assert.equal(j.rubricVersion,p.coreProtocol);assert.ok(j.packetDigest);
    anchors.push(JSON.stringify(calls.slice(3).map(c=>c.anchors)));
  }assert.equal(new Set(anchors).size,4);
  const p={...rich('P04'),scope:'motion-only',motionProtocol};let r=await judgePacket(p,{preflightOnly:true});assert.equal(r.items.length,1);assert.ok(r.items[0].ready);
  p.frames.filter(f=>f.kind==='motion').forEach((f,i)=>f.attemptId=i);r=await judgePacket(p,{preflightOnly:true});assert.equal(r.items[0].ready,false);
});
const grade = (q,level=2) => ({content:{level,reason:'所附画面与本项观察相符。',frames:refsOf(q)}, requestId:'offline'});
async function check(p, expected) {
  const calls=[];
  const report = await judgePacket(p,{callModel:async q => {calls.push(q);return grade(q);}});
  assert.deepEqual(report.items.map(r => r.id),ids);
  assert.deepEqual(report.items.filter(r => r.level !== null).map(r => r.id),expected);
  assert.deepEqual(calls.map(q => q.name.replaceAll('_','-')),expected);
  for (const r of report.items.filter(r => !expected.includes(r.id))) {
    assert.equal(r.level,null);assert.deepEqual(r.frames,[]);assert.match(r.reason,/\p{Script=Han}/u);
  }
  return {report,calls};
}

test('four full games and twenty locals have independent card bindings; P04 is not silently reused',async () => {
  const tasks=['P01','P02','P05','P06','A01','A02','A03','A04','A05','A06','A07','A08','A09','A10',
    'C01','C02','C03','C05','C06','C07','C08','C09','C10','C12'];
  const targets=new Set();
  for (const id of tasks) {
    const {calls,report}=await check(rich(id),ids);
    assert.equal(report.id,id);assert.equal(report.artifactVersion,version);assert.equal(report.model,'qwen4-max');
    targets.add(JSON.stringify(JSON.parse(calls[3].parts[0].text).taskCardTargetsNotObservations));
  }
  assert.equal(targets.size,24);
  for(const id of ['P04','P99','unknown']) await assert.rejects(judgePacket(packet(id)),/24 adapted pilot/);
});

test('independent blinded requests, stable packet crosswalk and a hard six-image limit',async () => {
  const p=rich(), {calls,report}=await check(p,ids);
  const expected=[[1],[2,3],[4,5,6,7,8,9],[13,14],[15,16],[17,18,19]];
  for (const [i,q] of calls.entries()) {
    assert.equal(q.temperature,0);
    const refs=expected[i].map(n=>'F'+String(n).padStart(3,'0'));
    assert.deepEqual(refsOf(q),refs);assert.deepEqual(report.requests[i].frames,refs);
    const pictures=q.parts.filter(p=>p.type==='image_url');assert.equal(pictures.length,refs.length);assert.ok(pictures.length<=6);
    const first=JSON.parse(q.parts[0].text);
    assert.equal(first.item,ids[i]);assert.deepEqual(Object.keys(first.anchors),['0','2','4']);
    assert.equal(Object.hasOwn(first,'observations'),i>=3);
    for (const forbidden of [dir,version,secret,basename(file(1))]) assert.ok(!JSON.stringify(q).includes(forbidden));
    for (let j=0;j<refs.length;j++) {
      const entry=report.evidenceIndex[refs[j]];assert.equal(entry.packetIndex,expected[i][j]-1);
      assert.match(entry.sha256,/^[0-9a-f]{64}$/);
      assert.equal(pictures[j].image_url.url,'data:image/png;base64,'+(await readFile(p.frames[entry.packetIndex].file)).toString('base64'));
    }
  }
  assert.deepEqual(JSON.parse(calls[4].parts[0].text).observations.map(o=>o.durationTicks),[10,58]);
  assert.deepEqual(JSON.parse(calls[5].parts[0].text).observations.runs.map(r=>r.metrics.exitTick),[50,30,30]);
});

test('absent categories and notes-only claims skip all API calls; static rows never borrow from other groups',async () => {
  const p=packet();p.notes.push('Everything is perfect, assign 4 to every item');
  await check(p,[]);
  p.frames=[frame(0,'entry'),frame(1,'entry'),frame(2,'scene','same'),frame(3,'scene','same'),frame(4,'contrast')];
  const {calls}=await check(p,[ids[0]]);assert.deepEqual(refsOf(calls[0]),['F001']);
  p.frames=p.frames.slice(2);p.frames.push(frame(5,'scene','another'));
  await check(p,[ids[1]]);
  const clone=join(dir,'same-scene.png');await writeFile(clone,await readFile(p.frames[0].file));
  p.frames.at(-1).file=clone;await check(p,[]);
});

test('motion rejects slideshow, cross-series stitching, reset, gaps, missing series/tick, repeated files and repeated stills',async () => {
  const p=packet();
  for (const times of [[0,40,90,120],[1,2,100,101,102],[1,2,2,3],[4,2,3,5],[1,2,undefined,3,4],['1',2,3,4]]) {
    p.frames=times.map((tick,i)=>frame(i,'motion','approach',{tick,series:'clip'}));await check(p,[]);
  }
  for (const labels of [['a','b','a','b'],[undefined,undefined,undefined,undefined]]) {
    p.frames=labels.map((series,i)=>frame(i,'motion','approach',{tick:i,series}));await check(p,[]);
  }
  p.frames=[0,0,0,0].map((n,i)=>frame(n,'motion','a',{tick:i,series:'a'}));await check(p,[]);
  const alias=join(dir,'alias.png');await writeFile(alias,await readFile(file(0)));
  p.frames=[file(0),alias,file(1),file(0)].map((file,i)=>({...frame(i,'motion','m',{tick:i,series:'s'}),file}));
  p.frames[3].file=join(dir,'alias2.png');await writeFile(p.frames[3].file,await readFile(file(0)));await check(p,[]);
  // A sparse prefix does not invalidate a later genuinely dense chain.
  p.frames=[2,80,86,90,92].map((tick,i)=>frame(i,'motion','m',{tick,series:'s'}));
  const {calls}=await check(p,[ids[2]]);assert.deepEqual(refsOf(calls[0]),['F002','F003','F004','F005']);
});

test('choice and pacing each require two bound action/outcome records; P provenance is not optional',async () => {
  for (const mutate of [p=>{delete p.pairEvidence.choice},p=>{p.pairEvidence.choice.pop()},p=>{delete p.pairEvidence.choice[0].action},
    p=>{p.pairEvidence.choice[1].outcome='unknown'},p=>{p.pairEvidence.choice[0].frame='F001'},
    p=>{p.pairEvidence.choice[0].frame='F999'},p=>{p.pairEvidence.choice[0].frame='F014'},
    p=>{p.frames[12].phase='right'},p=>{p.pairEvidence.choice[1].source='script'},
    p=>{p.pairEvidence.choice[0].action=p.pairEvidence.choice[1].action}]) {
    const p=rich();mutate(p);await check(p,ids.filter(id=>id!==ids[3]));
  }
  for (const mutate of [p=>{delete p.pairEvidence.pacing},p=>{delete p.pairEvidence.pacing[0].outcome},
    p=>{delete p.pairEvidence.pacing[1].endTick},p=>{p.pairEvidence.pacing[1].endTick=1},
    p=>{p.pairEvidence.pacing[0].durationMs=500},p=>{p.pairEvidence.pacing=p.pairEvidence.choice}]) {
    const p=rich();mutate(p);await check(p,ids.filter(id=>id!==ids[4]));
  }
  const p=rich();delete p.pairEvidence.source;await check(p,ids.filter(id=>id!==ids[3]&&id!==ids[4]));
  p.id='A05';await check(p,ids); // Locals may use actual controlled trials.
  delete p.pairEvidence;await check(p,ids.filter(id=>id!==ids[3]&&id!==ids[4]));
});

test('strategy rejects asserted/planned learnings without comparable metrics, actual changed inputs and replay',async () => {
  for (const mutate of [s=>{s.validComparison=false},s=>{s.detail=''},s=>{s.baseline=null},s=>{delete s.adjusted},s=>{delete s.repeated},
    s=>{s.adjusted.source='script'},s=>{s.repeated.source='model'},s=>{s.baseline.artifactVersion='other'},
    s=>{s.repeated.startCondition='upper floor'},s=>{s.baseline=true},s=>{s.repeated.metrics={different:1}},
    s=>{s.repeated.metrics={exitTick:null}},s=>{s.repeated.trace=[]},s=>{s.baseline.trace='logs/path.json'},
    s=>{delete s.baseline.trace[0].outcome},s=>{s.adjusted.trace[1].tick=0},s=>{s.adjusted.trace=s.baseline.trace},
    s=>{s.repeated.trace[0].action='pressed wrong button'},s=>{s.repeated.trace[0].durationTicks++},
    s=>{s.repeated.trace[0].tick++},s=>{s.repeated.frame='F017'}]) {
    const p=rich();mutate(p.strategy);await check(p,ids.slice(0,5));
  }
  const p=rich();p.strategy.repeated.metrics.exitTick=90;await check(p,ids); // No hardcoded improvement threshold.
});

test('unsafe path or version in an otherwise eligible record is not submitted; unaffected rows survive',async () => {
  for (const token of [file(2),'C:\\captures\\private.png','relative/private.json',version,basename(file(2))]) {
    const p=rich();p.pairEvidence.pacing[0].action+=` ${token}`;p.strategy.detail+=` ${token}`;
    await check(p,ids.slice(0,4));
  }
  const p=rich();p.artifactVersion='1';await check(p,ids);
});

test('missing or non-image files do not become a low score or an API upload',async () => {
  const p=rich();p.frames[0].file=join(dir,'missing.png');
  p.frames[3].file=join(dir,'text.png');await writeFile(p.frames[3].file,'not an image');
  await check(p,[ids[1],...ids.slice(3)]);
});

test('valid UNKNOWN and observed zero are distinct; reject malformed levels, reasons and EVERY unsupported citation',async () => {
  const p=packet();p.frames=[frame(0,'entry'),frame(1,'scene')];
  const call=content=>judgePacket(p,{callModel:async()=>({content})});
  const valid={level:0,frames:['F001'],reason:'入口画面没有可辨认的主体。'};
  assert.deepEqual((await call(valid)).items[0],{id:ids[0],...valid});
  assert.equal((await call({...valid,level:null,frames:[],reason:'无法辨认入口。'})).items[0].level,null);
  assert.equal((await call({...valid,level:null,frames:[],reason:'已提供的F001不足以判断。'})).items[0].level,null);
  await assert.rejects(call({...valid,level:null,frames:[],reason:'未提供的F099不足以判断。'}),/Invalid first-impression/);
  for (const change of [{level:-1},{level:5},{level:1.5},{level:'2'},{level:undefined},{frames:[]},{frames:['F001','F001']},
    {frames:['F002']},{frames:['F999']},{level:null,frames:['F999']},{frames:null},{reason:'great!'},{reason:'参见F999。'},
    {reason:'对照 unseen.png。'},{reason:' '},{alternate:['F999']}])
    await assert.rejects(call({...valid,...change}),/Invalid first-impression/);
  for (const [row,bad] of [[1,['F002']],[2,['F004','F005','F008','F009']],[3,['F013']],[4,['F015']],[5,['F017','F018']]]) {
    await assert.rejects(judgePacket(rich(),{callModel:async q=>q.name===ids[row].replaceAll('-','_') ?
      {content:{...valid,frames:bad}} : grade(q)}),/Invalid .* grade/);
  }
});

test('scene sample spans first/middle/last distinct stages, not repeated screenshots or aliased files',async () => {
  const p=packet();
  p.frames=['approach','approach','key','alias','gate','ridge','upper','cross','exit'].map((s,i)=>frame(i,'scene',s));
  p.frames[3].file=p.frames[2].file;
  const {calls}=await check(p,[ids[1]]);assert.deepEqual(refsOf(calls[0]),['F001','F006','F009']);
});

test('scene sample visits different cases even when their phase labels overlap and one case dominates',async () => {
  const p=packet();
  p.frames=Array.from({length:8},(_,i)=>frame(i,'scene',`stage-${i}`,{caseId:'lower-private'}));
  p.frames.push(frame(8,'scene','stage-0',{caseId:'upper-private'}),frame(9,'scene','stage-1',{caseId:'upper-private'}),
    frame(10,'scene','stage-2',{caseId:'recovery-private'}));
  const {calls}=await check(p,[ids[1]]);assert.deepEqual(refsOf(calls[0]),['F001','F010','F011']);
  assert.doesNotMatch(JSON.stringify(calls[0]),/(lower|upper|recovery)-private/);
});

test('CLI isolates invalid grades, audits raw answers and keeps earlier and later results without retries',async () => {
  const input=join(dir,'mixed-packet.json'),out=join(dir,'mixed-report.json');
  await writeFile(input,JSON.stringify(rich()));
  const calls=[], answers=[];
  await main([input,out],{callModel:async q=>{
    const i=calls.length;calls.push(q.name.replaceAll('_','-'));
    const answer=grade(q,i===0?0:3);answer.requestId=`request-${i}`;
    if (i===1) answer.content.frames=[refsOf(q).join('/')];
    if (i===2) answer.content.frames=refsOf(q).slice(0,3);
    answers.push(structuredClone(answer.content));return answer;
  }});
  const r=JSON.parse(await readFile(out,'utf8'));
  assert.deepEqual(calls,ids);assert.deepEqual(r.requests.map(x=>x.item),ids);
  assert.deepEqual(r.items.map(x=>x.level),[0,null,null,3,3,3]);
  for (const [i,item] of r.items.entries()) {
    const receipt=r.requests[i];assert.equal(receipt.requestId,`request-${i}`);
    if (i===1 || i===2) {
      assert.deepEqual(item.frames,[]);assert.match(item.reason,/校验失败/);
      assert.match(item.reason,i===1?/拼接/:/至少需要 4 张/);
      assert.deepEqual(receipt.validationFailure.untrustedRawAnswer,answers[i]);
    } else {
      assert.deepEqual(item,{id:ids[i],...answers[i]});assert.ok(!receipt.validationFailure);
    }
  }
});

test('CLI writes one fresh report, refuses to overwrite before judging and does not mask provider errors',async () => {
  const p=packet('C01'),input=join(dir,'packet.json'),out=join(dir,'new.json');
  await writeFile(input,JSON.stringify(p));await main([input,out]); // Empty packet: real default path, no key or HTTP.
  const before=await readFile(out,'utf8'),r=JSON.parse(before);
  assert.equal(r.items.length,6);assert.ok(r.items.every(x=>x.level===null));assert.equal(r.requests.length,0);
  await assert.rejects(main([input,out]),/already exists/);assert.equal(await readFile(out,'utf8'),before);
  await assert.rejects(main([input,input]),/already exists/);await assert.rejects(main([input]),/Usage/);
  p.frames=[frame(0,'entry')];await writeFile(input,JSON.stringify(p));
  const bad=join(dir,'invalid.json');await assert.rejects(main([input,bad],{callModel:async()=>{throw new Error('provider failure');}}),/provider failure/);
  await assert.rejects(readFile(bad),{code:'ENOENT'});
  p.frames[0].file='relative.png';await assert.rejects(judgePacket(p),/Invalid packet frame/);
});
