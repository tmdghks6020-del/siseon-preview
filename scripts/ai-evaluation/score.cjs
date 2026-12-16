// Offline evaluator. Reads local JSONL only; never calls an AI provider.
const fs=require('node:fs');
const path=require('node:path');
const {validateApiRoleTestOutput}=require('../../supabase/functions/_shared/api-role-test-validation.ts');
const cases=require('./cases.json');
const dimensions=['korean','factuality','balance','privacy'];
function scoreRecords(records,prices={}){
  const byId=new Map(cases.map(c=>[c.id,c]));
  const seen=new Set(), groups=new Map();
  for(const row of records){
    const fixture=byId.get(row.caseId);
    if(!fixture || typeof row.model!=='string' || !row.model.trim()) throw Error('Unknown case or missing model');
    const key=JSON.stringify([row.model,row.caseId]);
    if(seen.has(key)) throw Error('Duplicate model/case');
    seen.add(key);
    if(row.latencyMs!=null && (!Number.isFinite(row.latencyMs)||row.latencyMs<0)) throw Error('Invalid latency');
    for(const field of ['inputTokens','outputTokens']) if(row[field]!=null && (!Number.isSafeInteger(row[field])||row[field]<0)) throw Error('Invalid token count');
    let valid=false;
    if(!row.error) try {
      const output=typeof row.output==='string'?JSON.parse(row.output):row.output;
      if(fixture.role==='news_review') {
        if(!Array.isArray(output?.topics)||output.topics.length>1||output.topics.some(t=>t?.id!==1||typeof t.decision!=='string'||!t.decision.trim())) throw Error('Invalid news result');
      } else validateApiRoleTestOutput(fixture.role,output);
      // A structurally valid empty list can still miss the expected decision in
      // these fixed synthetic cases. Evaluate against each case's expectation.
      if(fixture.minTopics && (!Array.isArray(output?.topics)||output.topics.length<fixture.minTopics)) throw Error('Missing expected topics');
      valid=true;
    } catch { /* Invalid output is counted, never repaired. */ }
    const review={};
    for(const dimension of dimensions){
      const value=row.review?.[dimension];
      if(value!=null && (!Number.isInteger(value)||value<1||value>5)) throw Error('Review scores must be 1–5');
      review[dimension]=value??null;
    }
    const groupKey=JSON.stringify([row.model,fixture.role]);
    const group=groups.get(groupKey)||{model:row.model,role:fixture.role,attempts:0,valid:0,latencies:[],costs:[],reviews:Object.fromEntries(dimensions.map(d=>[d,[]]))};
    group.attempts++;if(valid)group.valid++;
    const price=prices[row.model];
    if(price && (!price.source || !price.date || !Number.isFinite(price.inputPerMillion) || !Number.isFinite(price.outputPerMillion) || price.inputPerMillion<0 || price.outputPerMillion<0)) throw Error('Invalid price reference');
    if(price && row.inputTokens!=null && row.outputTokens!=null) group.costs.push((row.inputTokens*price.inputPerMillion+row.outputTokens*price.outputPerMillion)/1e6);
    if(row.latencyMs!=null)group.latencies.push(row.latencyMs);
    if(valid) for(const d of dimensions) if(review[d]!=null)group.reviews[d].push(review[d]);
    groups.set(groupKey,group);
  }
  const models=[...new Set(records.map(r=>r.model))];
  return {groups:[...groups.values()].map(g=>({model:g.model,role:g.role,attempts:g.attempts,valid:g.valid,
    medianLatencyMs:g.latencies.length?g.latencies.sort((a,b)=>a-b)[Math.floor((g.latencies.length-1)/2)]:null,
    p95LatencyMs:g.latencies.length?g.latencies[Math.ceil(g.latencies.length*0.95)-1]:null,
    estimatedCostUsd:g.costs.length?Number(g.costs.reduce((a,b)=>a+b,0).toFixed(8)):null,costedAttempts:g.costs.length,
    review:Object.fromEntries(dimensions.map(d=>[d,{count:g.reviews[d].length,mean:g.reviews[d].length?Number((g.reviews[d].reduce((a,b)=>a+b,0)/g.reviews[d].length).toFixed(2)):null}]))})),
    missing:models.flatMap(model=>cases.filter(c=>!seen.has(JSON.stringify([model,c.id]))).map(c=>({model,caseId:c.id})))};
}
module.exports={scoreRecords};
if(require.main===module){
  const file=process.argv[2];
  if(!file){console.error('Usage: node scripts/ai-evaluation/score.cjs local-results.jsonl');process.exitCode=1;}
  else try {
    const records=fs.readFileSync(path.resolve(file),'utf8').split(/\r?\n/).filter(s=>s.trim()).map(s=>JSON.parse(s));
    const prices=process.argv[3]?JSON.parse(fs.readFileSync(path.resolve(process.argv[3]),'utf8')):{};
    console.log(JSON.stringify(scoreRecords(records,prices),null,2));
  } catch(error){console.error(error.message);process.exitCode=1;}
}
