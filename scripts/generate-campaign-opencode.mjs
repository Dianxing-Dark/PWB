import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { cp, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { createServer } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { byId, games } from '../campaign/games.mjs';
import { artifactDigest } from './browser-evaluation.mjs';
import { checkArtifact } from './artifact-preflight.mjs';

const {values:f}=parseArgs({options:{games:{type:'string'},out:{type:'string'},workers:{type:'string',default:'3'},
  opencode:{type:'string',default:'opencode'},'budget-ms':{type:'string',default:'420000'},'retry-from':{type:'string'}}});
assert(f.games&&f.out,'Usage: node scripts/generate-campaign-opencode.mjs --games=all|G03,G06 --out=NEW-DIR [--opencode=PATH] [--workers=3]');
assert(process.env.DASHSCOPE_API_KEY,'Set DASHSCOPE_API_KEY securely in the environment');
assert(process.platform==='darwin','This harness requires macOS sandbox-exec; do not run builder unsandboxed.');
const workers=Number(f.workers), budget=Number(f['budget-ms']);
assert(Number.isInteger(workers)&&workers>=1&&workers<=12&&Number.isInteger(budget)&&budget>=15000&&budget<=900000);
const ids=f.games==='all'?games.map(g=>g.id):f.games.split(',');
assert(ids.every(id=>Object.hasOwn(byId,id))&&new Set(ids).size===ids.length);
const root=await realpath('.'), output=resolve(f.out), baseURL=process.env.DASHSCOPE_BASE_URL??'https://dashscope.aliyuncs.com/compatible-mode/v1';
const endpoint=new URL(baseURL);
assert(endpoint.protocol==='https:'&&!endpoint.port&&!endpoint.username&&!endpoint.password&&!endpoint.search&&!endpoint.hash&&
  /^(dashscope(?:-intl|-us)?\.aliyuncs\.com|cn-hongkong\.dashscope\.aliyuncs\.com)$/.test(endpoint.hostname)&&endpoint.pathname==='/compatible-mode/v1');
await mkdir(output);
const relayToken=randomBytes(24).toString('hex');
const relay=createServer(async(req,res)=>{
  if(req.method!=='POST'||req.url!=='/v1/chat/completions'||req.headers.authorization!==`Bearer ${relayToken}`) return res.writeHead(404).end();
  try {
    const chunks=[];let length=0;
    for await(const chunk of req){length+=chunk.length;if(length>12*1024*1024) return res.writeHead(413).end();chunks.push(chunk);}
    const body=JSON.parse(Buffer.concat(chunks));
    if(body.model!=='qwen4-max') return res.writeHead(400).end();
    // The builder receives a per-run loopback token, never the actual provider secret.
    // Disable extended thinking for tool-call reliability. Keep native streamed tools.
    const provider=await fetch(new URL(endpoint.pathname+'/chat/completions',endpoint),{method:'POST',redirect:'error',signal:AbortSignal.timeout(240000),
      headers:{authorization:`Bearer ${process.env.DASHSCOPE_API_KEY}`,'content-type':'application/json'},
      body:JSON.stringify({...body,enable_thinking:false})});
    res.writeHead(provider.status,{'content-type':provider.headers.get('content-type')??'application/json','cache-control':'no-store'});
    if(provider.body) await pipeline(Readable.fromWeb(provider.body),res);
    else res.end();
  }catch{ if(!res.headersSent)res.writeHead(502,{'content-type':'application/json'}).end('{"error":{"message":"Builder provider relay unavailable"}}');else res.destroy(); }
});
await new Promise((ok,failed)=>{relay.once('error',failed);relay.listen(0,'127.0.0.1',ok);});
const sha=x=>createHash('sha256').update(x).digest('hex');
const save=(file,text)=>writeFile(file,typeof text==='string'?text:JSON.stringify(text,null,2)+'\n',{flag:'wx'});
const spec=await readFile('pilot/builder/campaign-opencode-contract.md','utf8');
const opencode=f.opencode.includes('/')?await realpath(f.opencode):f.opencode;
const index=[];
const custom={enabled_providers:['pwb-dashscope'],share:'disabled',autoupdate:false,
  provider:{'pwb-dashscope':{npm:'@ai-sdk/openai-compatible',name:'PWB DashScope',options:{baseURL:`http://127.0.0.1:${relay.address().port}/v1`,apiKey:'{env:PWB_BUILDER_RELAY}'},
    models:{'qwen4-max':{name:'Qwen4 Max',limit:{context:114688,output:16384}}}}},
  permission:{external_directory:'deny',webfetch:'deny',websearch:'deny',task:'deny',bash:{'*':'deny','apply_patch *':'allow','node --check *':'allow'}}};

async function builder(id){
  const dir=join(output,id), work=join(dir,'work'), scratch=join(dir,'runtime');
  const record={id,builder:'OpenCode',model:'pwb-dashscope/qwen4-max',budgetMs:budget,startedAt:new Date().toISOString()};
  await mkdir(dir); await mkdir(work); await mkdir(scratch);
  // Bind cwd/project access with macOS Seatbelt, not just a prompt. Runtime writes
  // stay in one case's scratch. Only public case inputs are copied to `work`.
  const escaped=path=>JSON.stringify(path);
  const repoParent=resolve(root,'..');
  const profile=`(version 1) (allow default)
    (deny file-read* (subpath ${escaped(repoParent)}))
    (allow file-read* (subpath ${escaped(work)}) (subpath ${escaped(scratch)}))
    (deny file-write*)
    (allow file-write* (subpath ${escaped(work)}) (subpath ${escaped(scratch)}) (literal "/dev/null"))`;
  const env={PATH:process.env.PATH,HOME:scratch,TMPDIR:scratch,XDG_CONFIG_HOME:join(scratch,'config'),
    XDG_DATA_HOME:join(scratch,'data'),XDG_CACHE_HOME:join(scratch,'cache'),XDG_STATE_HOME:join(scratch,'state'),
    PWB_BUILDER_RELAY:relayToken,OPENCODE_CONFIG_CONTENT:JSON.stringify(custom),
    OPENCODE_DISABLE_AUTOUPDATE:'1',OPENCODE_DISABLE_SHARE:'1',OPENCODE_DISABLE_LSP_DOWNLOAD:'1'};
  await save(join(work,'game.json'),byId[id]);
  await save(join(work,'BUILDER.md'),spec);
  record.inputs={rules:sha(spec),game:sha(JSON.stringify(byId[id]))};
  if(f['retry-from']){
    const from=join(resolve(f['retry-from']),id,'artifact');
    assert(await realpath(from)===from,'Retry artifact must be a normal path');
    assert((await checkArtifact(from)).pass,'Invalid retry artifact');
    await cp(from,work,{recursive:true,filter:src=>src===from||src.startsWith(from+sep)&&!['game.json','BUILDER.md'].includes(src.slice(from.length+1))});
  }
  const text=`Implement ${id} (${byId[id].title}) as a self-contained, polished runnable game. Read BUILDER.md and game.json now. Implement all browser functionality and observation requirements. ${f['retry-from']?'An earlier unverified game is staged; audit and fix it against the public contract. ':''}Use apply_patch to write files. In separate tool calls write a minimal index.html first, then gameplay JS (only ${byId[id].mode} mode needs implementing), then CSS. Keep every call small and do not repeat the contract or code in prose. Verify the JS parses. The browser game must be the delivered result.`;
  await save(join(dir,'prompt.txt'),text);
  const begin=Date.now();
  const run=await new Promise(done=>{
    const ps=spawn('/usr/bin/sandbox-exec',['-p',profile,opencode,'run','--pure','--dir',work,'--model',record.model,'--format','json','--title',`PWB build ${id}`,text],
      {cwd:work,env,detached:true,stdio:['ignore','pipe','pipe']});
    const chunks=[],errors=[];
    ps.stdout.on('data',v=>chunks.push(v)); ps.stderr.on('data',v=>errors.push(v));
    const kill=signal=>{try{process.kill(-ps.pid,signal);}catch{}};
    let timedOut=false, escalator=null;
    const deadline=setTimeout(()=>{timedOut=true;kill('SIGTERM');escalator=setTimeout(()=>kill('SIGKILL'),3000);},budget);
    ps.once('error',e=>errors.push(Buffer.from(e.message)));
    ps.once('close',(exitCode,signal)=>{clearTimeout(deadline);clearTimeout(escalator);done({exitCode,signal,timedOut,
      stdout:Buffer.concat(chunks).toString(),stderr:Buffer.concat(errors).toString()});});
  });
  const redact=x=>x.replaceAll(process.env.DASHSCOPE_API_KEY,'[REDACTED]').replaceAll(relayToken,'[REDACTED]');
  await save(join(dir,'opencode.jsonl'),redact(run.stdout));await save(join(dir,'opencode.stderr.txt'),redact(run.stderr));
  record.elapsedMs=Date.now()-begin;record.exitCode=run.exitCode;record.timedOut=run.timedOut;
  record.providerErrors=run.stdout.split('\n').flatMap(line=>{try{const e=JSON.parse(line);return e.type==='error'?[redact(JSON.stringify(e.error??e))]:[];}catch{return [];}});
  const checked=await checkArtifact(work);
  record.status=run.timedOut?'timeout':run.exitCode!==0||record.providerErrors.length?'builder_error':checked.pass?'delivered':'missing_artifact';
  record.preflight=checked;
  if(record.status==='delivered'){
    const artifact=join(dir,'artifact');
    await cp(work,artifact,{recursive:true,filter:src=>src===work||!['BUILDER.md','.git','.opencode'].includes(src.slice(work.length+1).split(sep)[0])});
    record.artifact=`${id}/artifact`;record.artifactVersion=await artifactDigest(artifact);
  }
  await save(join(dir,'build.json'),record);
  console.log(`${id} ${record.status} ${Math.round(record.elapsedMs/1000)}s`);
  return record;
}
let cursor=0;
try {
await Promise.all(Array.from({length:Math.min(workers,ids.length)},async()=>{
  while(cursor<ids.length){const i=cursor++,id=ids[i];try{index[i]=await builder(id);}catch(e){index[i]={id,status:'harness_error',reason:e.message};console.error(id,e.message);}}
}));
await save(join(output,'build-index.json'),{protocol:'campaign-opencode-v1',planned:ids,builds:index});
if(index.some(r=>r.status!=='delivered')) process.exitCode=1;
} finally {relay.closeAllConnections();await new Promise(done=>relay.close(done));}
