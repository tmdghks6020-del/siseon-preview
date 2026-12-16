const test = require('node:test');
const assert = require('node:assert/strict');
const { publicBetaTopicIds, requirePublicBetaTopics } = require('../supabase/functions/_shared/public-beta-input.ts');
const id = '11111111-1111-1111-1111-111111111111';
test('beta input checks each referenced topic once', () => {
  assert.deepEqual(publicBetaTopicIds({issuePrompts:[{topicId:id}],talkPrompts:[{topicId:id}],suggestionPrompt:{topicId:id}}), [id]);
});
test('beta visibility verification fails closed for missing rows and database errors', async () => {
  const context = {issuePrompts:[{topicId:id}],talkPrompts:[],suggestionPrompt:{topicId:id}};
  function client(result, calls) {
    const query = {};
    for (const method of ['select','in','eq','not','lte','is']) {
      query[method] = (...args) => { calls.push([method,...args]); return query; };
    }
    query.is = (...args) => { calls.push(['is',...args]); return Promise.resolve(result); };
    return {from: name => { calls.push(['from',name]); return query; }};
  }
  const calls = [];
  await requirePublicBetaTopics(client({data:[{id}],error:null},calls),context,new Date('2026-12-16T00:00:00Z'));
  assert.ok(calls.some(c => c[0]==='is' && c[1]==='hidden_at' && c[2]===null));
  assert.ok(calls.some(c => c[0]==='eq' && c[1]==='status' && c[2]==='approved'));
  for (const result of [{data:[],error:null},{data:[{id}],error:{message:'fixture'}}]) {
    await assert.rejects(requirePublicBetaTopics(client(result,[]),context), /공개 안건/);
  }
});
test('beta input rejects missing or malformed topic identifiers', () => {
  for (const context of [null, {}, {issuePrompts:[],talkPrompts:[],suggestionPrompt:{}},
    {issuePrompts:[{topicId:'invalid'}],talkPrompts:[],suggestionPrompt:{topicId:id}}]) {
    assert.throws(() => publicBetaTopicIds(context), /식별자/);
  }
});
