const test=require('node:test');
const assert=require('node:assert/strict');
const {scoreRecords}=require('../scripts/ai-evaluation/score.cjs');
test('offline scoring separates format, review, cost and missing cases',()=>{
  const result=scoreRecords([
    {caseId:'social-library',model:'fixture',output:{facebook:'가상',instagram:'가상'},latencyMs:100,inputTokens:100,outputTokens:50,review:{balance:4}},
    {caseId:'blog-bus',model:'fixture',output:'invalid JSON',latencyMs:200}
  ],{fixture:{inputPerMillion:1,outputPerMillion:2,date:'2026-12-16',source:'fixture'}});
  const social=result.groups.find(g=>g.role==='social_draft');
  assert.equal(social.valid,1);assert.equal(social.estimatedCostUsd,0.0002);
  assert.equal(social.review.balance.mean,4);assert.equal(social.review.factuality.mean,null);
  assert.equal(result.groups.find(g=>g.role==='naver_edit').valid,0);
  assert.equal(result.missing.length,4);
});
test('duplicate results and invalid measurements are rejected',()=>{
  const row={caseId:'social-library',model:'fixture',output:{}};
  assert.throws(()=>scoreRecords([row,row]),/Duplicate/);
  assert.throws(()=>scoreRecords([{...row,inputTokens:-1}]),/token/);
  assert.throws(()=>scoreRecords([{...row,review:{balance:6}}]),/Review/);
});

test('empty topics cannot pass cases with an explicit expected decision',()=>{
  const result=scoreRecords([
    {caseId:'news-library',model:'fixture',output:{topics:[]}},
    {caseId:'news-bus',model:'fixture',output:{topics:[{id:1,decision:'교통위원회가 배차를 검토한다'}]}},
    {caseId:'topic-library',model:'fixture',output:{topics:[]}}
  ]);
  assert.equal(result.groups.find(g=>g.role==='news_review').valid,1);
  assert.equal(result.groups.find(g=>g.role==='topic_selection').valid,0);
});
