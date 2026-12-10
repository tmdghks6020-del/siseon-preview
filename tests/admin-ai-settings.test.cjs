const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const source = (file) => readFileSync(path.resolve(__dirname, '..', file), 'utf8');
const automation = source('content-automation.js');
const router = source('supabase/functions/_shared/ai-router.ts');
const contentAdmin = source('supabase/functions/content-admin/index.ts');
const betaRunner = source('supabase/functions/beta-bot-runner/index.ts');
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

test('admin and beta text generation explicitly use the documented OpenRouter to Groq route', () => {
  assert.match(contentAdmin, /PRODUCTION_TEXT_ORDER\s*=\s*\['openrouter',\s*'groq'\]/);
  assert.match(contentAdmin, /PRODUCTION_TEXT_MODELS:[\s\S]*openrouter:\s*'nvidia\/nemotron-3-ultra-550b-a55b:free'[\s\S]*groq:\s*'openai\/gpt-oss-120b'/);
  assert.match(contentAdmin, /order,record:/);
  assert.match(betaRunner, /BETA_TEXT_ORDER:[\s\S]*=\s*\['openrouter','groq'\]/);
  assert.match(betaRunner, /BETA_TEXT_MODELS:[\s\S]*openrouter:'nvidia\/nemotron-3-ultra-550b-a55b:free'[\s\S]*groq:'openai\/gpt-oss-120b'/);
  assert.match(betaRunner, /order:BETA_TEXT_ORDER/);
});

test('Gemini image review connection test and production review share one model constant', () => {
  assert.match(contentAdmin, /const IMAGE_REVIEW_GEMINI_MODEL = 'gemini-3\.5-flash-lite'/);
  assert.match(contentAdmin, /const model = IMAGE_REVIEW_GEMINI_MODEL;/);
  assert.match(contentAdmin, /provider:'gemini',model:IMAGE_REVIEW_GEMINI_MODEL/);
});
