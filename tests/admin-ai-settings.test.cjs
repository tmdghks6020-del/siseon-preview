const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const source = (file) => readFileSync(path.resolve(__dirname, '..', file), 'utf8');
const automation = source('content-automation.js');
const router = source('supabase/functions/_shared/ai-router.ts');
const contentAdmin = source('supabase/functions/content-admin/index.ts');
const betaRunner = source('supabase/functions/beta-bot-runner/index.ts');
const testPage = source('ai-api-test.html');
const routerRuntime = import(pathToFileURL(path.resolve(__dirname, '..', 'supabase/functions/_shared/ai-router.ts')).href);

test('API settings show every provider and the actual production routes', () => {
  assert.match(automation, /const aiProviders = \['openrouter', 'groq', 'gemini', 'openai', 'exaone', 'cloudflare'\]/);
  assert.match(automation, /nvidia\/nemotron-3-ultra-550b-a55b:free/);
  assert.match(automation, /openai\/gpt-oss-120b/);
  assert.match(automation, /사진 검수[\s\S]{0,120}Gemini/);
  assert.match(automation, /비용이 발생/);
  assert.match(testPage, /실제 API 요청이며 유료 사용량/);
  assert.match(testPage, /외부 AI 업체에 전송/);
});

test('integration cards label saved AI account labels as test records, not active routing', () => {
  assert.match(automation, /integrationIdentityLabel\(provider\)/);
  const definition = automation.match(/function integrationIdentityLabel\(provider\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(definition, 'integration identity label helper exists');
  const label = new Function(`${definition}; return integrationIdentityLabel;`)();
  assert.equal(label('gemini'), '최근 테스트 모델');
  assert.equal(label('openrouter'), '최근 테스트 모델');
  assert.equal(label('facebook'), '연결 계정');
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

test('OpenRouter JSON format failures are distinguished from API connectivity failures', async () => {
  const { AiFailure, integrationFailureMessage } = await routerRuntime;
  const message = integrationFailureMessage('openrouter', new AiFailure('openrouter: 생성 결과 형식을 확인하지 못했습니다.', 502));
  assert.match(message, /API 응답은 받았지만 JSON 형식 검증에 실패했습니다/);
  assert.match(message, /인증 또는 네트워크 연결 오류와 구분됩니다/);
  assert.match(message, /운영 생성에도 JSON 응답이 필요하므로/);
  assert.equal(integrationFailureMessage('openrouter', new AiFailure('openrouter: 키·권한 확인 필요 (HTTP 401)', 401)), 'openrouter: 키·권한 확인 필요 (HTTP 401)');
});

test('AI router falls back from OpenRouter to Groq using only the injected mock transport', async () => {
  const { routeAi } = await routerRuntime;
  const requests = [];
  const recorded = [];
  const result = await routeAi({ prompt: 'synthetic fixture', maxTokens: 30 }, {
    order: ['openrouter', 'groq'],
    load: async (provider) => ({ credentials: {
      apiKey: `${provider}-test-key`,
      model: provider === 'openrouter' ? 'nvidia/nemotron-3-ultra-550b-a55b:free' : 'openai/gpt-oss-120b'
    } }),
    record: async (provider, error, model) => recorded.push({ provider, failed: Boolean(error), model }),
    fetcher: async (endpoint, init) => {
      requests.push({ endpoint, body: JSON.parse(init.body) });
      if (endpoint.includes('openrouter.ai')) {
        return new Response(JSON.stringify({ error: { message: 'fixture failure' } }), { status: 429, headers: { 'retry-after': '30' } });
      }
      return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }] }), { status: 200 });
    },
    validate: (value) => { if (value.ok !== true) throw new Error('fixture schema mismatch'); }
  });

  assert.deepEqual(requests.map(({ endpoint }) => new URL(endpoint).hostname), ['openrouter.ai', 'api.groq.com']);
  assert.deepEqual(result.attempts.map(({ provider, status }) => [provider, status]), [['openrouter', '실패'], ['groq', '성공']]);
  assert.equal(result.provider, 'groq');
  assert.deepEqual(recorded.map(({ provider, failed }) => [provider, failed]), [['openrouter', true], ['groq', false]]);
  assert.equal(requests[0].body.model, 'nvidia/nemotron-3-ultra-550b-a55b:free');
  assert.equal(requests[1].body.model, 'openai/gpt-oss-120b');
});
