// Isolated replay: never press the probe key on the player's page or count probe inputs.
export const restartProtocol = 'native-postwin-key-1';
export function restartStatus(p, build) {
  if (!p || p.protocol !== restartProtocol || p.id !== build.id || p.artifactVersion !== build.artifactVersion ||
      p.error || p.key !== 'r' || !Number.isFinite(p.origin) || p.origin !== p.endOrigin || p.navigations !== 0) return 'unknown';
  const {before:b, after:a, moved:m, events:es} = p;
  if (b?.outcome !== 'victory' || !a || !p.inputs?.some(k=>k.code==='KeyR'&&k.trusted===true&&k.attempt===b.attemptId&&k.tick===b.tick) || !Array.isArray(es) || !es.some(e => e.type === 'outcome_changed' &&
      e.data?.outcome === 'victory' && e.attemptId === b.attemptId && e.tick === b.tick)) return 'unknown';
  const reset = es.some(e => e.type === 'attempt_restarted' && e.attemptId === b.attemptId+1 && e.tick === 0);
  if (!reset && a.outcome === 'victory' && a.attemptId === b.attemptId && a.tick === b.tick) return 'unsupported';
  if (reset && a.attemptId === b.attemptId+1 && m?.attemptId === a.attemptId && a.outcome === 'none' && m.outcome === 'none' &&
      p.inputs.some(k=>k.code==='KeyD'&&k.trusted===true&&k.attempt===a.attemptId)&&
      m.tick > a.tick && a.avatar?.position?.some((x,i) => Math.abs(x-m.avatar?.position?.[i]) > .001)) return 'supported';
  return 'unknown';
}

export async function probeRestart(build, actions, {open,act,get,events}) {
  const p={protocol:restartProtocol,id:build.id,artifactVersion:build.artifactVersion,key:'r',navigations:0}; let page;
  try {
    page=await open(); page.on('framenavigated', f=>{if(f===page.mainFrame())p.navigations++;});
    const origin=()=>page.evaluate(()=>performance.timeOrigin); p.origin=await origin();
    for(const a of actions) await act(page,a.key,a.ms);
    p.before=await get(page);
    if(p.before.outcome==='victory') {
      await page.evaluate(()=>{window.__pwbProbeInputs=[];window.addEventListener('keydown',e=>{
        const s=window.__gameTest.getSnapshot();window.__pwbProbeInputs.push({code:e.code,trusted:e.isTrusted,tick:s.tick,attempt:s.attemptId});
      },{capture:true});});
      await act(page,'r',300); p.after=await get(page);
      if(p.after.outcome==='none') {await act(page,'d',150); p.moved=await get(page);}
      p.inputs=await page.evaluate(()=>window.__pwbProbeInputs);
    }
    p.events=await events(page); p.endOrigin=await origin();
  } catch(e){p.error=e.message;} finally{await page?.close();}
  return p;
}
