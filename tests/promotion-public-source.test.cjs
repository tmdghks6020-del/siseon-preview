const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const frontend=fs.readFileSync('content-automation.js','utf8');
const backend=fs.readFileSync('supabase/functions/content-admin/index.ts','utf8');
test('promotion review omits external article links',()=>assert.doesNotMatch(frontend,/sourceLinks|등록된 출처 없음/));
test('promotion lists skip article lookup',()=>assert.doesNotMatch(backend,/publicTopicSource|publicSourceLookupFailed/));
test('promotion lists match both legacy and normalized topic identifiers',()=>{
  assert.match(backend,/contentQuery\.in\('issue_id', \[issueId, 'topic-' \+ issueId\]\)/);
});
