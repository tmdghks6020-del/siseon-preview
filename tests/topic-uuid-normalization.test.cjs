const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const edge=fs.readFileSync('supabase/functions/content-admin/index.ts','utf8');
const source=edge.slice(edge.indexOf('const normalizeTopicUuid'),edge.indexOf('};',edge.indexOf('const normalizeTopicUuid'))+2)
  .replace('(value: unknown)','(value)');
const normalize=vm.runInNewContext(source+'; normalizeTopicUuid',{clean:value=>String(value || '').trim()});
test('topic route ids and database UUIDs resolve to the same UUID',()=>{
  const id='57e14ac9-7391-4af5-9ffb-870defb6ef5f';
  assert.equal(normalize('topic-'+id),id);
  assert.equal(normalize(id.toUpperCase()),id);
  assert.equal(normalize('topic-invalid'),'');
  assert.equal(normalize(''),'');
});
test('generate and list normalize before querying or invoking AI',()=>{
  assert.match(edge,/const issueId = normalizeTopicUuid\(body.issueId\)/);
  assert.match(edge,/\.eq\('id', topicId\)/);
  assert.match(edge,/if \(rawIssueId && !issueId\) return fail/);
});
