// A separate dense-motion witness on the published P04 build; never edit its v0.2 report.
import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {artifactDigest,startBrowser} from '../browser-evaluation.mjs';
import {serveReference} from '../server.mjs';
import {openP04Player} from '../p04-player-session.mjs';
import {motionProtocol} from './judge.mjs';

const [game,dest]=process.argv.slice(2);assert.ok(game&&dest,'p04-motion.mjs STAGED-P04-GAME NEW-DIR');
const published=await readFile(new URL('../../experiments/p04-experience-002/start-1/trace.json',import.meta.url),'utf8').then(JSON.parse);
const artifactVersion=await artifactDigest(game);assert.equal(artifactVersion,published.artifactVersion);
const input=published.actions[1];assert.ok(input.type==='hold'&&/^[wasd]$/.test(input.key)&&input.durationMs>=750);
const out=resolve(dest);await mkdir(out);const server=await serveReference(0,resolve(game));let browser;
try {
  ({browser}=await startBrowser({angleBackend:process.platform==='darwin'?'metal':'swiftshader'}));
  const {page}=await openP04Player(browser,server,out),frames=[],samples=[];
  const snap=()=>page.evaluate(()=>window.__gameTest.getSnapshot());
  await page.keyboard.down(input.key);
  try {
    // Keep the recorded initial hold uninterrupted. Sample contact and early pushing.
    await page.clock.runFor(200);
    for(let i=0;i<6;i++){
      const s=await snap(), file=join(out,`motion-${i}.png`);await page.screenshot({path:file});
      assert.deepEqual(await snap(),s);assert.equal(s.attemptId,0);
      if(i)assert.ok(s.tick>samples.at(-1).tick&&s.tick-samples.at(-1).tick<=6);
      frames.push({file,kind:'motion',phase:'initial-push',caseId:'normal-entry',attemptId:0,series:'hold-1',tick:s.tick});samples.push(s);
      if(i<5)await page.clock.runFor(64);
    }
  }finally{await page.keyboard.up(input.key);}
  assert.notDeepEqual(samples[0].box.position,samples.at(-1).box.position);
  const packet={id:'P04',artifactVersion,scope:'motion-only',motionProtocol,frames,notes:[],samples,
    input:{key:input.key,from:'first published natural start, first hold (prefix replay)'},browser:browser.version()};
  await writeFile(join(out,'packet.json'),JSON.stringify(packet,null,2)+'\n',{flag:'wx'});
  console.log(`P04 dense witness: ${frames.map(f=>f.tick).join(', ')}. Not a judgment.`);
}finally{await browser?.close();await server.close();}
