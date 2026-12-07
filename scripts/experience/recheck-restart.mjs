// An offline browser check on an archived natural win. Never creates a player offer.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {artifactDigest,startBrowser} from '../browser-evaluation.mjs';
import {serveReference} from '../server.mjs';
import {openNative,get,events} from './native-page.mjs';
import {probeRestart,restartStatus} from './restart.mjs';
const [evidence,trace,out]=process.argv.slice(2);assert.ok(out,'recheck-restart.mjs EVIDENCE NATURAL-WIN-TRACE NEW-JSON');
const [e,t]=await Promise.all([evidence,trace].map(async f=>JSON.parse(await readFile(f))));
assert.equal(t.id,e.id);assert.equal(t.artifactVersion,e.artifactVersion);assert.equal(await artifactDigest(e.gameDir),e.artifactVersion);
assert.ok(t.kind==='natural'&&!t.error&&t.firstWin?.outcome==='victory');
const server=await serveReference(0,e.gameDir);let browser;
try{
  ({browser}=await startBrowser({angleBackend:process.platform==='darwin'?'metal':'swiftshader'}));
  const probe=await probeRestart(e,t.actions.filter(a=>a.phase==='first'),{get,events,open:()=>openNative(browser,server,e),
    act:async(page,key,ms)=>{if(key!=='wait')await page.keyboard.down(key);try{await page.clock.runFor(ms);}finally{if(key!=='wait')await page.keyboard.up(key);}}});
  const status=restartStatus(probe,e);await writeFile(out,JSON.stringify({status,probe,browser:browser.version(),sourceRun:t.run},null,2)+'\n',{flag:'wx'});console.log(e.id,status);
}finally{await browser?.close();await server.close();}
