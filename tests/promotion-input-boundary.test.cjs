const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');
const source = fs.readFileSync(__dirname + '/../supabase/functions/content-admin/index.ts', 'utf8');
const generate = source.slice(source.indexOf('async function generate('), source.indexOf('async function loadAi('));

test('unverified promotion input never reaches an AI provider', async () => {
  let calls = 0;
  const fn = vm.runInNewContext(stripTypeScriptTypes(generate, {mode:'strip'}) + '\ngenerate', {
    runAi: async () => { calls++; }, promptFor: value => JSON.stringify(value)
  });
  await assert.rejects(fn({title:'가상 미공개 입력'}, null), /공개된 안건/);
  await assert.rejects(fn({title:'가상 미공개 입력'}), /공개된 안건/);
  assert.equal(calls, 0);
});
