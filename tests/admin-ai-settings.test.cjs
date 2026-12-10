const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const source = (file) => readFileSync(path.resolve(__dirname, '..', file), 'utf8');
const automation = source('content-automation.js');
const router = source('supabase/functions/_shared/ai-router.ts');
const testPage = source('ai-api-test.html');

test('API settings show every provider and the actual production routes', () => {
  assert.match(automation, /const aiProviders = \['openrouter', 'groq', 'gemini', 'openai', 'exaone', 'cloudflare'\]/);
  assert.match(automation, /nvidia\/nemotron-3-ultra-550b-a55b:free/);
  assert.match(automation, /openai\/gpt-oss-120b/);
  assert.match(automation, /사진 검수[\s\S]{0,120}Gemini/);
  assert.match(automation, /비용이 발생/);
  assert.match(testPage, /실제 API 요청이며 유료 사용량/);
  assert.match(testPage, /외부 AI 업체에 전송/);
});

test('EXAONE test model uses the provider documented model ID', () => {
  assert.match(router, /exaone:\s*'k-exaone'/);
  assert.match(testPage, /exaone:'k-exaone'/);
});
