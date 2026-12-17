const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const src=fs.readFileSync('app.js','utf8');
const {topicQuality,topicProgressDisplay}=Function(src.slice(src.indexOf('const topicAiLabels='),src.indexOf("document.querySelector('#discoverTopicNews')"))+';return {topicQuality,topicProgressDisplay}')();
test('review flags empty content, duplicate choices without requiring sources',()=>{
 const msg=topicQuality({voteOptions:['A',' A ']},[]);
 assert.ok(!msg.includes("출처"));
 for(const key of ['질문','배경','선택지','논거'])assert.ok(msg.includes(key));
});
test('fallback preserves timing and error without echoing input',()=>{
 const el={dataset:{}},ui=topicProgressDisplay(el,'대기');
 ui.attempt({provider:'gemini',status:'started',model:'test'});
 ui.attempt({provider:'gemini',status:'failed',reason:'secret 429'});
 ui.attempt({provider:'groq',status:'started'});
 ui.attempt({provider:'groq',status:'succeeded'});
 ui.finish(true,'완료');
 assert.match(el.textContent,/Gemini.*한도.*Groq.*완료.*초/);
 assert.ok(!el.textContent.includes('secret'));
});
