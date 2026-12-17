import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { advance, compileGrid, initial, shiftOptions } from '../campaign/engine.mjs';
import { assertGeneratedView, readGeneratedView, restrictCampaignNetwork } from './campaign-observation.mjs';

const directions = { U:'up', D:'down', L:'left', R:'right', W:'wait', E:'pulse' };
const gridKeys = { U:'ArrowUp',D:'ArrowDown',L:'ArrowLeft',R:'ArrowRight',W:'Space',E:'e' };
export const actionsFor = game => game.family === 'operations' ? ['1','2','3','4'] : game.family === 'network'
  ? ['A','B','C','D','E','F','G','H','1','2','UNDO','GO'] : ['U','D','L','R','W',...(game.mode === 'decoy' ? ['E'] : [])];
const take = (s,g,l) => ({ turn:s.turn,status:s.status,at:s.at,crates:s.crates,markers:s.markers,
  spent:s.spent,collapsed:s.collapsed,enemy:s.enemy,escort:s.escort,recruited:s.recruited,charge:s.charge,
  pulses:s.pulses,stun:s.stun,resources:s.resources,routes:s.routes,selected:s.selected,game:g.id,
  docked:s.crates?.filter((pos,i)=>l.dock[l.cells[l.crates[i]]]===pos).length,
  targetProgress:s.resources ? Object.entries(l.goal).reduce((n,[name,goal])=>n+Math.min(goal,s.resources[name]),0):undefined });

export const observationKey = (s) => JSON.stringify([s.at,s.crates,s.markers,s.spent,s.collapsed,s.resources,s.routes,s.recruited,s.pulses]);
const levelFor = stage => stage.map ? compileGrid(stage) : stage;
export function tokenFor(game, level, state, action) {
  if (game.family === 'operations') return String(1 + shiftOptions(game.mode,level,state).findIndex(row=>row.id===action));
  if (game.family === 'network') return { route1:'1',route2:'2',undo:'UNDO',dispatch:'GO' }[action] ?? action;
  return Object.entries(directions).find(([,a])=>a===action)?.[0];
}

export async function openSeat(browser, url, game, out, { capture = true, generated = false } = {}) {
  if (capture) await mkdir(out,{recursive:true});
  const page = await browser.newPage({ viewport:{width:1280,height:940}, deviceScaleFactor:1, serviceWorkers:'block',acceptDownloads:false });
  const errors = [], rows = [], frames = [];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('requestfailed',r=>errors.push(`request failed: ${new URL(r.url()).pathname}`));
  page.on('response',r=>{ if (r.status() >= 400) errors.push(`HTTP ${r.status()}: ${new URL(r.url()).pathname}`); });
  await restrictCampaignNetwork(page,url,errors);
  // Read-only input observer. No test action writes game state or injects a winning path.
  await page.addInitScript(() => {
    const inputs=[];
    Object.defineProperty(window,'__campaignInputs',{value:inputs});
    addEventListener('keydown',e=>inputs.push({code:e.code,key:e.key,trusted:e.isTrusted,at:performance.now()}),true);
  });
  let sector=0, level=levelFor(game.stages[0]), state=initial(game,level), signature, attempt=0;
  const root=page.locator('#app');
  const screen = () => page.locator('#playfield').innerHTML();
  async function verify(events) {
    if(generated){assert.deepEqual(errors,[]); return assertGeneratedView(game,await readGeneratedView(page),sector+1,state,events);}
    const status = sector === game.stages.length - 1 && state.status==='cleared' ? 'complete' : state.status;
    assert.equal(await root.getAttribute('data-status'),status,`${game.id}/s${sector+1}: browser/shadow status disagreement`);
    assert.equal(await root.getAttribute('data-sector'),String(sector+1));
    assert.equal(await root.getAttribute('data-turn'),String(state.turn));
    assert.deepEqual(errors,[]);
  }
  async function shot(kind) {
    if (!capture) return null;
    const file = `${String(frames.length+1).padStart(4,'0')}-${kind}.png`;
    await page.screenshot({ path:join(out,file), timeout:8000, animations:'allow' });
    frames.push({file,kind,sector:sector+1,attempt,turn:state.turn,afterInput:rows.length});
    return file;
  }
  try {
    await page.goto(url,{ waitUntil:'load' });
    await root.locator('#feedback').waitFor();
    if(generated) await page.waitForFunction(()=>{
      try{return Object.keys(JSON.parse(document.querySelector('#pwb-observation[type="application/json"]')?.textContent??'{}')??{}).length>0;}
      catch{return false;}
    },null,{timeout:5000});
    signature=await page.evaluate(()=>performance.timeOrigin);
    await verify();
  } catch (e) { await page.close(); throw e; }
  async function press(token, phase) {
    let action, key;
    const control = ['RETRY','NEXT'].includes(token);
    if (control) key=token==='RETRY' ? 'r' : 'Enter';
    else {
      assert(actionsFor(game).includes(token),`Unregistered action ${token}`);
      if (game.family === 'operations') {
        action=shiftOptions(game.mode,level,state)[Number(token)-1].id; key=token;
      } else if (game.family === 'network') {
        action={1:'route1',2:'route2',UNDO:'undo',GO:'dispatch'}[token] ?? token;
        key={UNDO:'Backspace',GO:'Enter'}[token] ?? token.toLowerCase();
      } else { action=directions[token]; key=gridKeys[token]; }
    }
    const before={...take(state,game,level),sector:sector+1,attempt};
    const clockBefore=await page.evaluate(()=>({ count:window.__campaignInputs.length, origin:performance.timeOrigin }));
    assert.equal(clockBefore.origin,signature);
    await page.keyboard.press(key);
    const input=await page.evaluate(n=>({ count:window.__campaignInputs.length,last:window.__campaignInputs[n] }),clockBefore.count);
    assert.equal(input.count,clockBefore.count+1,'no corresponding browser keydown');
    assert(input.last?.trusted && (input.last.key===key || (key==='Space'&&input.last.key===' ')),'untrusted or wrong input');
    let events=[];
    if (control) {
      if (token==='NEXT') { assert.equal(state.status,'cleared'); sector=(sector+1)%game.stages.length; }
      attempt++;
      level=levelFor(game.stages[sector]); state=initial(game,level);
      events=[{type:token==='RETRY'?'sector_retried':sector===0?'campaign_restarted':'sector_entered'}];
    } else {
      const result=advance(game,level,state,action); state=result.state; events=result.events;
    }
    await verify(events);
    const feedback=await page.locator('#feedback').textContent();
    if (!generated && !control && state.message && !(sector===game.stages.length-1&&state.status==='cleared')) assert.equal(feedback,state.message);
    const row={i:rows.length+1,phase,token,action:action??token,key,input:input.last,before,
      after:{...take(state,game,level),sector:sector+1,attempt},events,feedback};
    rows.push(row);
    return row;
  }
  return { page, rows, frames, errors, press, shot, screen, signature,
    snapshot:()=>({sector:sector+1,attempt,state:take(state,game,level)}), get level(){return level;}, get state(){return state;},
    close:()=>page.close() };
}
