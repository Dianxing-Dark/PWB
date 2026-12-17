import assert from 'node:assert/strict';

export function expectedObservation(game,state) {
  if(game.family==='operations') return {resources:state.resources};
  if(game.family==='network') return {routes:state.routes,selected:state.selected};
  const {at,crates,markers,spent,collapsed,enemy,escort,recruited,charge,pulses,stun}=state;
  return {at,crates,markers,spent,collapsed,enemy,escort,recruited,charge:charge??null,pulses,stun};
}

export async function restrictCampaignNetwork(page,url,issues) {
  const allowed=new URL(url).origin;
  await page.context().route('**/*',route=>{
    const request=route.request(), target=new URL(request.url());
    if(target.origin===allowed&&request.method()==='GET') return route.continue();
    issues.push(`Nonlocal or non-GET request blocked (${target.protocol})`);
    return route.abort('blockedbyclient');
  });
  await page.context().routeWebSocket('**/*',ws=>{ issues.push('WebSocket request blocked');ws.close(); });
}

export async function readGeneratedView(page){
  return page.evaluate(()=>{
    const app=document.querySelector('#app'), feedback=document.querySelector('#feedback');
    const observation=document.querySelector('#pwb-observation[type="application/json"]');
    let board;
    try { board=JSON.parse(observation?.textContent??'null'); } catch { board=null; }
    const style=feedback&&getComputedStyle(feedback);
    const box=feedback?.getBoundingClientRect();
    return {sector:app?.dataset.sector??null,status:app?.dataset.status??null,turn:app?.dataset.turn??null,message:feedback?.innerText.trim()??'',
      code:feedback?.dataset.code??'',visible:Boolean(box?.width&&box?.height&&style.display!=='none'&&style.visibility!=='hidden'&&Number(style.opacity)>0),board};
  });
}

export function assertGeneratedView(game,view,sector,state,events){
  assert.equal(view.sector,String(sector),'wrong sector');
  assert.equal(view.status,sector===game.stages.length&&state.status==='cleared'?'complete':state.status,'wrong terminal status');
  assert.equal(view.turn,String(state.turn),'wrong turn');
  assert.deepEqual(view.board,expectedObservation(game,state),'gameplay state does not match contract');
  assert(view.visible&&view.message,'feedback absent or not visible');
  const code=events?.findLast(e=>e.type==='action_blocked'||e.type==='sector_failed'||e.type==='exit_denied');
  if(code) assert.equal(view.code,code.code??code.type,'wrong or absent rule denial/failure code');
  return view;
}
