'use strict';
const STAGES=[
{name:'First echo',map:['###########','#@....+..x#','#.##.##...#','#s...#...e#','#.+....s..#','###########']},
{name:'Twin refuges',map:['###########','#@..s#...x#','#.#.+#.#..#','#.#...e#..#','#...#..+s.#','###########']},
{name:'Chamber of echoes',map:['#############','#@...#s....x#','#..+.#.##.#.#','#.#....e..+.#','#.s..#....s.#','#############']}
];
const DIRS=[[-1,0],[0,1],[1,0],[0,-1]];
const app=document.getElementById('app');
const boardEl=document.getElementById('board');
const feedbackEl=document.getElementById('feedback');
const obsEl=document.getElementById('pwb-observation');
let S=null;
function rc(i){return [Math.floor(i/S.w),i%S.w];}
function loadStage(k){
  const st=STAGES[k],h=st.map.length,w=st.map[0].length;
  S={sector:k,status:'active',turn:0,w,h,grid:[],player:-1,enemy:-1,exit:-1,markers:[],collected:[],refuges:new Set(),cells:[]};
  for(let r=0;r<h;r++)for(let c=0;c<w;c++){
    const ch=st.map[r][c],i=r*w+c;
    S.grid.push(ch==='#'?'wall':ch==='+'?'refuge':ch==='x'?'exit':'floor');
    if(ch==='@')S.player=i;
    if(ch==='e')S.enemy=i;
    if(ch==='x')S.exit=i;
    if(ch==='s')S.markers.push(i);
    if(ch==='+')S.refuges.add(i);
  }
  buildBoard();
  setFeedback('Sector '+(k+1)+' — '+st.name+'. Collect every ◇, then reach ✕. The echo moves on even turns and cannot enter refuge +.',null);
  render();
}
function buildBoard(){
  boardEl.innerHTML='';
  boardEl.style.setProperty('--cols',S.w);
  boardEl.style.setProperty('--rows',S.h);
  S.cells=[];
  for(let i=0;i<S.w*S.h;i++){
    const d=document.createElement('div');
    d.className='cell '+S.grid[i];
    boardEl.appendChild(d);
    S.cells.push(d);
  }
}
function bfsStep(from,to){
  if(from===to)return from;
  const prev=new Array(S.w*S.h).fill(-2);
  prev[from]=-1;
  const q=[from];
  while(q.length){
    const cur=q.shift();
    if(cur===to)break;
    const [r,c]=rc(cur);
    for(const [dr,dc] of DIRS){
      const nr=r+dr,nc=c+dc;
      if(nr<0||nc<0||nr>=S.h||nc>=S.w)continue;
      const ni=nr*S.w+nc;
      if(prev[ni]!==-2||S.grid[ni]==='wall'||S.refuges.has(ni))continue;
      prev[ni]=cur;q.push(ni);
    }
  }
  if(prev[to]===-2)return -1;
  let cur=to;
  while(prev[cur]!==from)cur=prev[cur];
  return cur;
}
function setFeedback(text,code){
  feedbackEl.textContent=text;
  if(code)feedbackEl.dataset.code=code;else delete feedbackEl.dataset.code;
}
function fail(code,text){S.status='failed';setFeedback(text,code);render();}
function clearSector(){
  if(S.sector===STAGES.length-1){
    S.status='complete';
    setFeedback('All three sectors cleared — the maze falls silent. Victory! Press Enter to play again from Sector 1.',null);
  }else{
    S.status='cleared';
    setFeedback('Sector cleared! Every marker collected and you reached the exit. Press Enter for the next sector (R retries this one).',null);
  }
  render();
}
function act(dr,dc){
  if(!S||S.status!=='active')return;
  const wait=(dr===0&&dc===0);
  let dest=S.player;
  if(!wait){
    const [r,c]=rc(S.player),nr=r+dr,nc=c+dc;
    if(nr<0||nc<0||nr>=S.h||nc>=S.w||S.grid[nr*S.w+nc]==='wall'){
      setFeedback('A wall blocks that way — no turn spent.', 'terrain');
      render();return;
    }
    dest=nr*S.w+nc;
  }
  S.turn++;
  const oldEnemy=S.enemy;
  S.player=dest;
  if(!S.collected.includes(dest)&&S.markers.includes(dest)){
    S.collected.push(dest);
    setFeedback('Marker collected ('+S.collected.length+'/'+S.markers.length+').'+(S.collected.length===S.markers.length?' All markers found — head for the exit ✕!':''),null);
  }else if(wait){
    setFeedback('You hold still and listen. Turn '+S.turn+'.',null);
  }else{
    setFeedback('You move. Turn '+S.turn+'.',null);
  }
  if(S.player===oldEnemy){fail('enemy_contact','You stepped into the echo\'s square — it consumed you. Press R to retry this sector.');return;}
  if(S.turn%2===0){
    const step=bfsStep(S.enemy,S.player);
    if(step!==-1)S.enemy=step;
  }
  if(S.enemy===S.player){fail('enemy_contact','The echo caught you on turn '+S.turn+'. Press R to retry this sector.');return;}
  if(S.player===S.exit){
    if(S.collected.length===S.markers.length){clearSector();return;}
    setFeedback('The exit stays sealed — '+(S.markers.length-S.collected.length)+' marker(s) still missing.','exit_denied');
  }
  render();
}
function retry(){if(S)loadStage(S.sector);}
function advance(){
  if(!S)return;
  if(S.status==='cleared')loadStage(S.sector+1);
  else if(S.status==='complete')loadStage(0);
}
function render(){
  app.dataset.sector=String(S.sector+1);
  app.dataset.status=S.status;
  app.dataset.turn=String(S.turn);
  document.getElementById('sector-label').textContent='Sector '+(S.sector+1)+' / '+STAGES.length+' — '+STAGES[S.sector].name;
  const pill=document.getElementById('status-pill');
  pill.textContent=S.status.toUpperCase();
  pill.className='pill-'+S.status;
  document.getElementById('turn-val').textContent=String(S.turn);
  document.getElementById('markers-val').textContent=S.collected.length+' / '+S.markers.length;
  document.getElementById('echo-val').textContent=S.status==='active'?((S.turn+1)%2===0?'moves next turn':'resting this turn'):'silent';
  document.getElementById('refuge-val').textContent=S.refuges.has(S.player)?'you are sheltered':'safe ground';
  for(let i=0;i<S.cells.length;i++){
    const cell=S.cells[i];
    let cls='cell '+S.grid[i],glyph='';
    if(S.markers.includes(i)&&!S.collected.includes(i)){cls+=' has-marker';glyph='◇';}
    if(S.grid[i]==='refuge')glyph='+';
    if(i===S.exit){glyph=S.collected.length===S.markers.length?'✕':'⊗';cls+=S.collected.length===S.markers.length?' open':' locked';}
    if(i===S.enemy){cls+=' has-echo';glyph='◉';}
    if(i===S.player){cls+=' has-player';glyph='@';}
    cell.className=cls;
    cell.textContent=glyph;
  }
  const next=document.getElementById('btn-next');
  next.classList.toggle('hidden',!(S.status==='cleared'||S.status==='complete'));
  next.textContent=S.status==='complete'?'Play again (Enter)':'Next sector (Enter)';
  obsEl.textContent=JSON.stringify({at:S.player,crates:[],markers:S.collected.slice(),spent:[],collapsed:[],enemy:S.enemy,escort:-1,recruited:false,charge:null,pulses:0,stun:0});
}
const KEYMAP={ArrowUp:[-1,0],ArrowRight:[0,1],ArrowDown:[1,0],ArrowLeft:[0,-1],w:[-1,0],d:[0,1],s:[1,0],a:[0,-1],W:[-1,0],D:[0,1],S:[1,0],A:[0,-1]};
window.addEventListener('keydown',e=>{
  if(e.repeat)return;
  const k=e.key;
  if(KEYMAP[k]){e.preventDefault();act(KEYMAP[k][0],KEYMAP[k][1]);return;}
  if(k===' '){e.preventDefault();act(0,0);return;}
  if(k==='r'||k==='R'){e.preventDefault();retry();return;}
  if(k==='Enter'){e.preventDefault();advance();return;}
  if(k==='Backspace'){e.preventDefault();return;}
});
document.getElementById('btn-up').addEventListener('click',()=>act(-1,0));
document.getElementById('btn-down').addEventListener('click',()=>act(1,0));
document.getElementById('btn-left').addEventListener('click',()=>act(0,-1));
document.getElementById('btn-right').addEventListener('click',()=>act(0,1));
document.getElementById('btn-wait').addEventListener('click',()=>act(0,0));
document.getElementById('btn-retry').addEventListener('click',retry);
document.getElementById('btn-next').addEventListener('click',advance);
loadStage(0);
