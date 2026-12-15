const {test}=require('node:test');
const assert=require('node:assert/strict');
const load=()=>import('../supabase/functions/_shared/topic-candidate-validation.ts');
const context={mode:'news',selectedField:'전체 분야',sourceCount:1};
const candidate=()=>({
  category:'사회·복지',title:'공공시설 운영 기준을 어떻게 정할까?',intro:'시설 운영 시간에 관한 기준을 논의합니다.',
  facts:['시설 운영 시간이 달라질 수 있습니다.','이용자와 운영자의 일정도 고려해야 합니다.'],
  forText:'운영 시간을 늘리면 늦게 방문하는 이용자의 접근성이 좋아질 수 있습니다. 인력 배치도 함께 검토할 수 있습니다.',
  againstText:'기존 시간을 유지하면 추가 인력과 운영 비용을 줄일 수 있습니다. 제한된 예산을 다른 서비스에 쓸 수 있습니다.',
  voteOptions:['운영 시간 확대','기존 시간 유지'],isHypothetical:false,headlineRefs:[1]
});
test('optional review metadata and single-source references are safely normalized',async()=>{
  const {normalizeTopicCandidates}=await load();
  const item=candidate();delete item.headlineRefs;
  const result=normalizeTopicCandidates({candidates:[item]},context);
  assert.equal(result.candidates.length,1);
  assert.deepEqual(result.candidates[0].headlineRefs,[1]);
  assert.match(result.candidates[0].editorialReview,/운영자/);
});
test('one invalid candidate does not discard valid candidates',async()=>{
  const {normalizeTopicCandidates}=await load();
  const broken=candidate();delete broken.forText;
  const result=normalizeTopicCandidates({candidates:[broken,candidate()]},context);
  assert.equal(result.candidates.length,1);assert.match(result.rejected[0],/forText/);
});
test('missing facts and arguments are reported without fabrication',async()=>{
  const {normalizeTopicCandidates}=await load();
  const broken=candidate();broken.facts=[];delete broken.againstText;
  assert.throws(()=>normalizeTopicCandidates({candidates:[broken]},context),/againstText.*facts/);
});
test('ambiguous sources and unmarked hypothetical drafts are rejected',async()=>{
  const {normalizeTopicCandidates}=await load();
  const item=candidate();delete item.headlineRefs;
  assert.throws(()=>normalizeTopicCandidates({candidates:[item]},{...context,sourceCount:2}),/headlineRefs/);
  assert.throws(()=>normalizeTopicCandidates({candidates:[{...candidate(),isHypothetical:true}]},context),/가상 사례/);
});
