const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const frontend=fs.readFileSync('content-automation.js','utf8');
const backend=fs.readFileSync('supabase/functions/content-admin/index.ts','utf8');
const start=frontend.indexOf('  const sourceUrls =');
const end=frontend.indexOf('\n  const jsonValue',start);
assert.ok(start>=0 && end>start);
const render=vm.runInNewContext('(item => {\n'+frontend.slice(start,end)+'\nreturn sourceLinks;})',{
  esc:value=>String(value).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
});
test('public topic source is shown once and unsafe URLs are excluded',()=>{
  const url='https://news.example/article?a=1&b=2';
  const html=render({sources:[url,'javascript:alert(1)'],publicTopicSource:url});
  assert.equal((html.match(/<a /g)||[]).length,1);
  assert.match(html,/a=1&amp;b=2/);
  assert.doesNotMatch(html,/javascript:/);
});
test('failed lookup is distinguishable from no source',()=>{
  assert.match(render({publicTopicSourceLookupFailed:true,publicSourceLookupFailed:true}),/조회 실패/);
  assert.match(render({}),/등록된 출처 없음/);
});
test('source lookup is limited to published non-hidden topics and validates URLs',()=>{
  const block=backend.slice(backend.indexOf('      const topicIds ='),backend.indexOf('      const jobMap ='));
  assert.match(block,/\.in\('status',\['approved','archived'\]\)/);
  assert.match(block,/\.not\('published_at','is',null\)\.is\('hidden_at',null\)/);
  assert.match(block,/parsePublisherHttps\(clean\(topic\.source_url,1500\)\)/);
  assert.match(block,/publicSourceLookupFailed = Boolean\(topicError\)/);
});
test('promotion lists match both legacy and normalized topic identifiers',()=>{
  assert.match(backend,/contentQuery\.in\('issue_id', \[issueId, 'topic-' \+ issueId\]\)/);
});
