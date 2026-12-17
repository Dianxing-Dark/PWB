import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { games } from '../campaign/games.mjs';
import { artifactDigest } from './browser-evaluation.mjs';
import { checkArtifact } from './artifact-preflight.mjs';

const [, , option, arg] = process.argv;
assert.equal(process.argv.length, 4);
assert(option === '--write' || option === '--check', 'Use --write NEW-DIR or --check RELEASE-DIR');
const release = resolve(arg);
const json = async p => JSON.parse(await readFile(p,'utf8'));
const ids = games.map(g=>g.id);
const emit = async(p,data)=>writeFile(p,JSON.stringify(data,null,2)+'\n',{flag:'wx'});
const equalScore = (a,b) => {
  assert.equal(a.artifactVersion,b.artifactVersion);
  assert.equal(a.evaluatorVersion,b.evaluatorVersion);
  assert.equal(a.gate,'PASS');assert.equal(b.gate,'PASS');assert.equal(b.measuredItems,11);
  assert.equal(b.continuationProtocol,'standardized_post_ending_takeover');
  assert.deepEqual(a.items.slice(0,9),b.items.slice(0,9));
  assert.deepEqual(b.items.map(i=>i.max),[10,10,10,16,12,12,10,5,5,5,5]);
  assert.equal(b.items.some(i=>!Number.isFinite(i.points)),false);
  assert.equal(Math.round(b.items.reduce((s,i)=>s+i.points,0)*100)/100,b.score);
};

if(option==='--check'){
  const index=await json(join(release,'index.json'));
  assert.deepEqual(index.games.map(g=>g.id),ids);
  for(const row of index.games){
    const {id}=row, dir=join(release,id);
    const natural=await json(join(dir,'score.json')), matched=await json(join(dir,'score-matched-opportunity.json'));
    equalScore(natural,matched);
    assert.equal(await artifactDigest(join(dir,'game')),row.artifactVersion,id);
    assert.equal(matched.artifactVersion,row.artifactVersion,id);
    assert.equal(natural.score,row.naturalScore,id);assert.equal(matched.score,row.matchedScore,id);
    assert.deepEqual(natural.interval,row.naturalInterval,id);
    assert.deepEqual(await json(join(dir,'rubric.json')),await json(`pilot/experience/campaign-calibration/${id}.json`),id);
  }
  console.log(`Verified ${index.games.length} released games, checksums, rubric links and score arithmetic.`);
  process.exit(0);
}

const source = await json('pilot/experience/campaign-release-sources.json');
assert.deepEqual(Object.keys(source),ids);
const exec = promisify(execFile);
const verified = new Map();
for(const name of new Set(Object.values(source))){
  assert.match(name,/^campaign-e2e-[a-zA-Z0-9-]+$/);
  const {stdout}=await exec(process.execPath,['scripts/rescore-campaign-experience.mjs',`runs/${name}`],{maxBuffer:256*1024});
  for(const row of JSON.parse(stdout)){
    assert(row.verified&&row.gate==='PASS'&&Number.isFinite(row.matched?.score),`${row.id} missing final rescore`);
    assert.equal(source[row.id],name,`${row.id} mismatched final selection`);
    verified.set(row.id,row);
  }
}
assert.equal(verified.size,ids.length);
const recordedBuilds = new Map();
for(const name of (await readdir('runs')).filter(n=>n.startsWith('campaign-')).sort()) for(const id of ids){
  try {
    const file=`runs/${name}/${id}/build.json`, build=await json(file);
    if(build.id===id&&build.builder==='OpenCode'&&build.status==='delivered'&&build.artifactVersion){
      const key=`${id}/${build.artifactVersion}`;
      if(!recordedBuilds.has(key)) recordedBuilds.set(key,file);
    }
  } catch(e){if(e.code!=='ENOENT')throw e;}
}

await mkdir(release);
const rows=[];
for(const game of games){
  const {id}=game, dir=join(release,id), run=`runs/${source[id]}`, from=join(run,id);
  const natural=await json(join(from,'score.json')), matched=await json(join(from,'score-matched-opportunity.json'));
  const qualification=await json(join(from,'qualification.json')), render=await json(join(from,'render-integrity.json'));
  equalScore(natural,matched);
  assert.equal(natural.source,'OpenCode');assert.equal(natural.buildStatus,'delivered');
  assert.equal(qualification.status,'pass');assert.equal(render.status,'pass');
  assert.equal(qualification.durability.status,'verified');assert(qualification.durability.elapsedMs>=600000);
  assert.equal(qualification.durability.samePage,true);
  assert(qualification.durability.normal>=10 && qualification.durability.primary>=10 && qualification.durability.secondary>=10);
  assert.equal(natural.cohort.planned,6);assert.equal(matched.cohort.planned,6);
  assert(matched.cohort.eligible>=4);
  const frozen=join(from,'frozen-build');
  assert((await checkArtifact(frozen)).pass,`${id} not a local browser package`);
  assert.equal(await artifactDigest(frozen),natural.artifactVersion);
  const buildRecord=recordedBuilds.get(`${id}/${natural.artifactVersion}`);
  assert(buildRecord,`${id} missing delivered OpenCode build receipt`);
  assert.deepEqual(await json(join(from,'rubric.json')),await json(`pilot/experience/campaign-calibration/${id}.json`),`${id} rubric mismatch`);
  await mkdir(dir);
  await cp(frozen,join(dir,'game'),{recursive:true,errorOnExist:true,force:false});
  for(const file of ['rubric.json','score.json','score-matched-opportunity.json']) await cp(join(from,file),join(dir,file),{force:false,errorOnExist:true});
  const row={id,title:game.title,zh:game.zh,entry:`${id}/game/index.html`,artifactVersion:natural.artifactVersion,
    evaluatorVersion:natural.evaluatorVersion,gate:'PASS',naturalScore:natural.score,
    naturalInterval:natural.interval,naturalItems:natural.measuredItems,matchedScore:matched.score,matchedItems:matched.measuredItems,
    firstClears:natural.cohort.wins,naturalEligible:natural.cohort.eligible,matchedEligible:matched.cohort.eligible,
    evidenceRun:run,buildRecord};
  rows.push(row);
}
await emit(join(release,'index.json'),{version:'campaign-opencode-v1',games:rows});
console.log(`Packaged ${rows.length} OpenCode games, ${rows.length} independently rescored matched-opportunity totals.`);
