const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const app=fs.readFileSync('app.js','utf8');
const source=app.slice(app.indexOf('function topicSlideHeadlines('),app.indexOf('function mountStoryPilot('));
const headlines=vm.runInNewContext('('+source.trim()+')');
test('every generated photo receives a relevant caption',()=>{
  const slides=headlines({title:'질문 제목',cardSummary:'안건 요약',cardFor:'첫 이유',cardAgainst:'둘째 이유'},['확대','유지'],5);
  assert.deepEqual(Array.from(slides),['질문 제목','안건 요약','선택지\n확대 · 유지','확대\n첫 이유','유지\n둘째 이유']);
});
test('legacy topics use intro when a summary is missing',()=>{
  const slides=headlines({title:'제목',intro:'배경 설명'},['찬성','반대'],3);
  assert.equal(slides[1],'배경 설명');
  assert.ok(slides[2].includes('찬성'));
});
