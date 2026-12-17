import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { byId } from '../campaign/games.mjs';
import { artifactDigest } from './browser-evaluation.mjs';
import { scoreCampaign, scoreMatchedOpportunity } from './campaign-score.mjs';

const [, , arg] = process.argv;
assert(arg&&process.argv.length===3,'Usage: node scripts/rescore-campaign-experience.mjs RUN-DIRECTORY');
const runDir=resolve(arg);
const json=async file=>JSON.parse(await readFile(file,'utf8'));
const run=await json(join(runDir,'run.json'));
if(run.artifact){
  const a=resolve(runDir,run.artifact); assert(a.startsWith(runDir+sep));
  assert.equal(await artifactDigest(a),run.artifactVersion,'Frozen reference changed');
}
const summary=[];
for(const id of run.ids) {
  assert(Object.hasOwn(byId,id),'Unexpected campaign ID');
  const dir=join(runDir,id);
  const [card, qualified, judgments, original]=await Promise.all(['rubric','qualification','judgments','score'].map(f=>json(join(dir,`${f}.json`))));
  if(run.source==='OpenCode'&&original.artifactVersion) assert.equal(await artifactDigest(join(dir,'frozen-build')),original.artifactVersion);
  else assert.equal(original.artifactVersion,run.artifactVersion);
  assert.equal(original.evaluatorVersion,run.evaluatorVersion);
  for(const row of Object.values(judgments)) {
    if(row.status==='scored') assert((row.files?.length??0)>0&&row.files.every(file=>Object.hasOwn(row.digests??{},file)),'Unbound scored evidence');
    for(const [file,digest] of Object.entries(row.digests??{})) {
      const path=resolve(dir,file); assert(path.startsWith(dir+sep),'Evidence path escapes game directory');
      assert.equal(digest,createHash('sha256').update(await readFile(path)).digest('hex'),`${id} evidence changed: ${file}`);
    }
  }
  const seats=run.mode==='offline'||(run.source==='OpenCode'&&qualified.status!=='pass'&&original.cohort.planned===0)?[]:await Promise.all(Array.from({length:run.seats},(_,i)=>json(join(dir,'players',`seat-${String(i+1).padStart(2,'0')}`,'session.json'))));
  const recomputed={...scoreCampaign({game:byId[id],card,qualified,judgments,seats,minEligible:run.minEligible}),artifactVersion:original.artifactVersion,evaluatorVersion:run.evaluatorVersion,
    ...(Object.hasOwn(original,'source')?{source:run.source,buildStatus:original.buildStatus}:{})};
  if(!Object.hasOwn(original,'qualificationIssues')) delete recomputed.qualificationIssues;
  assert.deepEqual(recomputed,original,`${id}: saved score differs from deterministic recomputation`);
  let matched=null;
  if(run.matchedOpportunity&&qualified.status==='pass'){
    const archived=await json(join(dir,'score-matched-opportunity.json'));
    const seats=await Promise.all(Array.from({length:run.seats},(_,i)=>json(join(dir,'matched-opportunity',
      `takeover-${String(i+1).padStart(2,'0')}`,'session.json'))));
    for(const seat of seats){
      assert.notEqual(seat.firstClear,true,'A scripted seat cannot have an autonomous clear');
      const lead=(seat.rows??[]).filter(row=>row.phase==='standardized_lead_in');
      assert.equal(seat.opportunityReached,lead.some(row=>row.after.sector===3&&row.events.some(e=>e.type==='sector_cleared')),
        'A standardized opportunity must be supported by a recorded native-input ending');
    }
    const alternate=scoreMatchedOpportunity({game:byId[id],card,qualified,judgments,minEligible:run.minEligible},seats);
    const checked={...alternate,items:alternate.items.map(row=>['continuation','activity'].includes(row.id)?
      {...row,evidence:row.evidence.map(path=>path.replace(/^players\//,'matched-opportunity/'))}:row),
      artifactVersion:original.artifactVersion,evaluatorVersion:run.evaluatorVersion};
    assert.deepEqual(checked,archived,`${id}: stored matched-opportunity score differs from recomputation`);
    matched={score:checked.score,interval:checked.interval,eligible:checked.cohort.eligible};
  }
  summary.push({id,gate:recomputed.gate,score:recomputed.score,interval:recomputed.interval,verified:true,...(matched?{matched}:{})});
}
console.log(JSON.stringify(summary,null,2));
