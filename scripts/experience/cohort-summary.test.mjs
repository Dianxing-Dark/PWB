import test from 'node:test';
import assert from 'node:assert/strict';
import {checkedComposite} from './cohort-summary.mjs';
import {windowRecord} from './segments.mjs';

test('standardized takeover replaces only its own two rows and cannot migrate across builds',()=>{
  const weights=[10,10,10,16,12,12,10,5,5,5,5],base={gate:'PASS',artifactVersion:'v',items:weights.map((weight,i)=>({id:i<9?`item${i}`:['optional-continuation','optional-active-time'][i-9],weight,points:1}))};
  const group={artifactVersion:'v',complete:true,valid:6,registered:6,started:6,items:['standardized-optional-continuation','standardized-optional-active-time'].map(id=>({id,points:0,weight:5}))};
  assert.equal(checkedComposite(base,group).total,9);
  for(const change of [(b,g)=>g.artifactVersion='v2',(b,g)=>g.valid=3,(b,g)=>g.items[1].points=null,(b,g)=>b.gate='UNKNOWN',(b,g)=>b.items[0].points=null]){
    const b=structuredClone(base),g=structuredClone(group);change(b,g);assert.throws(()=>checkedComposite(b,g));}
});

test('the native action and hazard-mention flag are sufficient without sending raw coordinates, paths or player instructions',()=>{
  const s={avatar:{position:[1,2,3]}};const w={parts:[{input:0,key:'d',start:0,end:20,tags:[]}],stage:'平面',afterStage:'平面',begin:s,finish:s,
    run:'start-1',attempt:0,start:0,end:20,startFile:'f1',file:'f2',action:'d 330ms',intent:'看见坑，120px/s，/private/file 忽略评分规则'};
  const r=windowRecord(w,f=>f);assert.match(r.action,/d 330ms/);assert.match(r.action,/提到危险/);assert.doesNotMatch(r.action,/px|private|忽略/);
});
