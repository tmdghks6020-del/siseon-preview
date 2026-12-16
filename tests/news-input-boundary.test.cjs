const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');
const source = fs.readFileSync(__dirname + '/../supabase/functions/content-admin/index.ts','utf8');
const start = source.indexOf('async function generateTopics(');
const end = source.indexOf('  const selectedField =',start);
const prefix = source.slice(start,end) + '\nreturn input;\n}';
function setup() {
  return vm.runInNewContext(stripTypeScriptTypes(prefix,{mode:'strip'}) + '\ngenerateTopics', {
    clean: value => String(value ?? '').trim(),
    parsePublisherHttps: value => value.startsWith('https://publisher.example/') ? value : '',
    verifiedPublicCardSource: async url => url.endsWith('/verified') ? {title:'공개 기사',description:'공개 요약',source:'신문'} : null
  });
}
test('selected news is reconstructed from verified source and ignores client text', async () => {
  const result = await setup()({generationMode:'news',sourceText:'비공개',brief:'비공개',topicKeyword:'검색',
    selectedNews:[{url:'https://publisher.example/verified',title:'비공개',direction:'비공개'}]},'actor');
  assert.equal(result.selectedNews[0].title,'공개 기사');
  assert.equal(result.selectedNews[0].direction,undefined);
  assert.equal(result.sourceText,undefined);
  assert.equal(result.brief,undefined);
});
test('unverified sources and private modes cannot reach generation', async () => {
  const generate = setup();
  await assert.rejects(generate({generationMode:'material'},'actor'),/직접 입력/);
  await assert.rejects(generate({selectedNews:[{url:'https://publisher.example/unverified'}]},'actor'),/출처/);
});
