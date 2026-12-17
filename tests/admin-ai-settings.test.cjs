const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { existsSync } = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { runInNewContext } = require('node:vm');

const source = (file) => readFileSync(path.resolve(__dirname, '..', file), 'utf8');
const automation = source('content-automation.js');
const app = source('app.js');
const indexHtml = source('index.html');
const router = source('supabase/functions/_shared/ai-router.ts');
const contentAdmin = source('supabase/functions/content-admin/index.ts');
const betaRunner = source('supabase/functions/beta-bot-runner/index.ts');
const testPage = source('ai-api-test.html');
const telemetryMigrationPath = path.resolve(__dirname, '..', 'supabase/migrations/202612110001_ai_usage_events.sql');
const telemetryMigration = existsSync(telemetryMigrationPath) ? readFileSync(telemetryMigrationPath, 'utf8') : '';
const telemetryModulePath = path.resolve(__dirname, '..', 'supabase/functions/_shared/ai-telemetry.ts');
const telemetryRuntime = existsSync(telemetryModulePath) ? import(pathToFileURL(telemetryModulePath).href) : Promise.resolve({});
const routerRuntime = import(pathToFileURL(path.resolve(__dirname, '..', 'supabase/functions/_shared/ai-router.ts')).href);

test('Hydrogen failure falls back to Groq with separate usage records', async () => {
  const { routeAi } = await routerRuntime;
  const records = [];
  const result = await routeAi({prompt:'가상 자료',taskName:'social_draft'}, {
    order:['gemini','groq'],
    load:async () => ({credentials:{apiKey:'fixture'}}),
    record:async (provider,error,model,usage) => records.push([provider,usage.outcome,usage.isFallback]),
    fetcher:async url => String(url).includes('googleapis.com')
      ? Response.json({error:{message:'fixture'}},{status:429})
      : Response.json({choices:[{message:{content:'{"ok":true}'}}],usage:{prompt_tokens:4,completion_tokens:2}})
  });
  assert.equal(result.provider,'groq');
  assert.deepEqual(records,[['gemini','failure',false],['groq','success',true]]);
});

test('Hydrogen production routing is limited to verified public input paths', () => {
  assert.match(contentAdmin, /\.not\('published_at','is',null\)\.is\('hidden_at',null\)/);
  assert.match(contentAdmin, /HYDROGEN_PRODUCTION_ENABLED && publicInput \? HYDROGEN_TEXT_ORDER : PRODUCTION_TEXT_ORDER/);
  assert.match(contentAdmin, /mode === 'news' && \(!Array\.isArray\(input\.selectedNews\)/);
  assert.ok(contentAdmin.includes('|| Boolean(verifiedSelection?.length)'));
  assert.match(contentAdmin, /!keyword && !suppliedText && !suppliedUrl && !clean\(input\.brief\)/);
});

test('Hydrogen text requests use JSON and exclude thought parts', async () => {
  const { requestAi } = await routerRuntime;
  const result = await requestAi('gemini', { apiKey: 'fixture' }, {
    prompt: '가상 자료', taskName: 'social_draft', maxTokens: 7000
  }, async (url, init) => {
    assert.match(url, /models\/gemini-4-hydrogen:generateContent$/);
    assert.equal(init.headers['x-goog-api-key'], 'fixture');
    const body = JSON.parse(init.body);
    assert.equal(body.generationConfig.responseMimeType, 'application/json');
    assert.equal(body.generationConfig.maxOutputTokens, 7000);
    return Response.json({
      candidates: [{ content: { parts: [{ thought: true, text: 'hidden' }, { text: '{"ok":true}' }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 3 }
    });
  });
  assert.equal(result.parsed.ok, true);
  assert.deepEqual(result.usage, { inputTokens: 10, outputTokens: 8 });
});

test('Hydrogen truncation permits fallback and safety rejection stops it', async () => {
  const { requestAi } = await routerRuntime;
  const credentials = { apiKey: 'fixture' };
  const task = { prompt: '가상 자료' };
  await assert.rejects(requestAi('gemini', credentials, task, async () =>
    Response.json({ candidates: [{ finishReason: 'MAX_TOKENS' }] })), error => error.kind === 'invalid_response' && !error.terminal);
  await assert.rejects(requestAi('gemini', credentials, task, async () =>
    Response.json({ candidates: [{ finishReason: 'SAFETY' }] })), error => error.terminal === true);
});
const betaContentPolicy = import(pathToFileURL(path.resolve(__dirname, '..', 'supabase/functions/_shared/beta-content-policy.ts')).href);
const privacyRedactionRuntime = import(pathToFileURL(path.resolve(__dirname, '..', 'supabase/functions/_shared/privacy-redaction.ts')).href);
const apiRoleValidationRuntime = import(pathToFileURL(path.resolve(__dirname, '..', 'supabase/functions/_shared/api-role-test-validation.ts')).href);

test('community comment review redacts common direct identifiers before provider submission', async () => {
  const { redactPublicTextForAi, redactTextFieldsForAi } = await privacyRedactionRuntime;
  const sourceText = '010-1234-5678 / 02 123 4567 / 900101-1234567 / person@example.com / @member_22 / https://example.com/profile';
  const redacted = redactPublicTextForAi(sourceText);
  assert.match(redacted, /\[전화번호\]/);
  assert.match(redacted, /\[식별번호\]/);
  assert.match(redacted, /\[이메일\]/);
  assert.match(redacted, /\[계정표시\]/);
  assert.match(redacted, /\[링크\]/);
  assert.doesNotMatch(redacted, /010-1234-5678|02 123 4567|900101-1234567|person@example\.com|@member_22|https:\/\//);
  const safePayload = redactTextFieldsForAi({ title: '안건 person@example.com', facts: ['010-1234-5678'], voteOptions: ['@member_22'], metadata: { url: 'https://example.com/profile', count: 3 } });
  assert.deepEqual(safePayload, { title: '안건 [이메일]', facts: ['[전화번호]'], voteOptions: ['[계정표시]'], metadata: { url: '[링크]', count: 3 } });
  const communityReview = contentAdmin.slice(contentAdmin.indexOf('async function reviewCommunityTopic('),contentAdmin.indexOf('async function generateTopics('));
  assert.equal(communityReview.includes('runAi('),false);
  assert.match(communityReview,/manual_review_required/);
  const rewrite = contentAdmin.slice(contentAdmin.indexOf("if (action === 'topics-rewrite')"), contentAdmin.indexOf("if (action === 'topics-save')"));
  assert.doesNotMatch(rewrite, /await runAi\(/);
  assert.match(contentAdmin, /PRODUCTION_TEXT_ORDER = \['groq', 'cloudflare', 'openrouter'\]/);
});

test('beta content policy rejects AI-authored first-person experience claims', async () => {
  const { containsUnattributedPersonalExperience } = await betaContentPolicy;
  assert.equal(containsUnattributedPersonalExperience('제가 최근 실업급여를 신청하려다 서류를 준비했던 경험을 나누고 싶습니다.'), true);
  assert.equal(containsUnattributedPersonalExperience('나는 실제로 주식에 투자해 본 경험이 있습니다.'), true);
  assert.equal(containsUnattributedPersonalExperience('제가 최근 이사했을 때 겪은 일이 있습니다.'), true);
  assert.equal(containsUnattributedPersonalExperience('최근에 재개발 구역을 직접 둘러보면서 새로운 주택 공급과 주민 이주의 불편함을 동시에 경험했습니다.'), true);
  assert.equal(containsUnattributedPersonalExperience('최근에 재개발 조합에 참여하면서 이주비 지원 문제를 경험했습니다.'), true);
  assert.equal(containsUnattributedPersonalExperience('지난 주말에 새 교통 정책을 직접 이용해 보고 불편함을 느꼈습니다.'), true);
  assert.equal(containsUnattributedPersonalExperience('실업급여 신청 경험이 있다면 어떤 서류가 필요했는지 공유해 주세요.'), false);
  assert.equal(containsUnattributedPersonalExperience('두 선택의 장단점을 함께 비교해 볼 필요가 있습니다.'), false);
});

test('beta bot validates generated text with the personal-experience policy', () => {
  const betaBot = readFileSync(path.resolve(__dirname, '..', 'supabase/functions/beta-bot-runner/index.ts'), 'utf8');
  assert.match(betaBot, /import \{ containsUnattributedPersonalExperience \} from '\.\.\/\_shared\/beta-content-policy\.ts'/);
  assert.match(betaBot, /if\(containsUnattributedPersonalExperience\(v\)\)throw new Error/);
  assert.match(betaBot, /AI 닉네임을 제목이나 본문에 넣지 않습니다[\s\S]*?사람인 것처럼 자신이 직접 겪거나/);
});

test('API settings show every provider and the actual production routes', () => {
  assert.match(automation, /const aiProviders = \['openrouter', 'groq', 'gemini', 'openai', 'exaone', 'cloudflare'\]/);
  assert.match(automation, /nvidia\/nemotron-3-ultra-550b-a55b:free/);
  assert.match(automation, /openai\/gpt-oss-120b/);
  assert.match(automation, /사진 검수[\s\S]{0,120}Gemini/);
  assert.match(automation, /Free tier는 제공 한도 내 무과금이며 한도를 넘으면 요청이 거부됩니다/);
  assert.match(automation, /Developer tier는 모델별 토큰 단가로 청구됩니다/);
  assert.match(automation, /Groq Free tier 한도 초과 시 요청은 거부되고 Developer tier는 과금됩니다/);
  assert.match(automation, /Groq \(openai\/gpt-oss-120b\) → Cloudflare \(@cf\/meta\/llama-3\.3-70b-instruct-fp8-fast\) → OpenRouter/);
  assert.match(automation, /자동 전환 경로 시험은 Groq → Cloudflare → OpenRouter를 실제 호출하며 사용량·요금이 발생할 수 있습니다/);
  assert.match(automation, /과거 시험 응답이며 현재 운영 모델의 정상 작동이나 잔액을 보증하지 않습니다/);
  assert.match(automation, /마지막 시험 기록 성공`/);
  assert.match(automation, /마지막 시험 응답 모델.*운영 경로 모델이라고 단정하지 않습니다/);
  assert.match(automation, /Gemini 검수 실패 때만 대체로 호출됩니다/);
  assert.match(automation, /하루 10,000 Neurons까지 무료이며 초과 요청은 거부됩니다/);
  assert.match(automation, /Paid 요금제는 무료 할당량 초과분에 \$0\.011\/1,000 Neurons가 적용됩니다/);
  assert.match(automation, /운영 ON\/OFF와 마지막 시험 결과는 별도 정보입니다/);
  assert.match(automation, /OFF 공급자와 재시도 대기 중인 공급자는 서버 실행 순서에서 건너뜁니다/);
  assert.match(automation, /summarizeIntegrationStates/);
  assert.match(testPage, /실제 API 요청이며 유료 사용량/);
  assert.match(testPage, /공개 자료 SNS·블로그 초안과 자동 뉴스 검토·후보 생성은 Hydrogen → Groq → Cloudflare → OpenRouter/);
  assert.match(automation, /Gemini \(gemini-4-hydrogen\) → Groq/);
  assert.match(testPage, /외부 AI 업체에 전송/);
  assert.match(testPage, /OpenRouter 텍스트 시험은 Nemotron 3\.5 Lightning Free, 운영 fallback은 Nemotron 3 Ultra Free/);
  assert.match(testPage, /이 페이지 결과만으로 운영 모델의 품질 순위를 판단하지 마세요/);
});

test('AI provider cards show data handling notes and official links', () => {
  for (const provider of ['openai','gemini','groq','cloudflare','openrouter','exaone']) {
    const entry = automation.match(new RegExp(`${provider}: \\{[^\\n]*privacy: '[^']+', privacyUrl: 'https://[^']+'`));
    assert.ok(entry, `${provider} has a data handling note and reference`);
  }
  assert.match(automation, /<strong>입력 데이터 처리<\/strong>/);
  assert.match(automation, /target="_blank" rel="noopener noreferrer"/);
  assert.match(automation, /실제 계정 설정·요금제·OpenRouter 경유 모델 제공자의 정책에 따라 달라질 수 있으니 공식 안내와 계정 설정을 확인하세요/);
});
test('fixed production models are not exposed as editable connection fields', () => {
  const gemini = automation.match(/gemini: \{[^\n]+/)?.[0] || '';
  const cloudflare = automation.match(/cloudflare: \{[^\n]+/)?.[0] || '';
  assert.ok(gemini);
  assert.ok(cloudflare);
  assert.doesNotMatch(gemini, /name:'model'/);
  assert.doesNotMatch(cloudflare, /name:'model'/);
  assert.match(gemini, /모델은 운영 경로별로 고정되어 있습니다/);
  assert.ok(cloudflare.includes('운영 모델은 @cf/meta/llama-3.3-70b-instruct-fp8-fast로 고정되어 있습니다'));
  assert.match(gemini, /아래 기능별 우선순위에서 공급자를 선택할 수 있습니다/);
});
test('AI runtime-state helpers are served with a cache-busted admin operations script', () => {
  assert.match(indexHtml, /admin-operations\.js\?v=audit-csv-20261215/);
  assert.match(indexHtml, /content-automation\.js\?v=ai-fixed-model-fields-20261216/);
  assert.match(automation, /id="aiUsageSummaryAlert" class="ai-usage-alert" role="alert" hidden/);
  assert.match(automation, /function renderAiUsageFailureWarning\(rows, days=30\)/);
  assert.match(automation, /summary\.attempts >= 3 && summary\.successes \/ summary\.attempts < 0\.8/);
});

test('integration cards label saved AI account labels as test records, not active routing', () => {
  assert.match(automation, /integrationIdentityLabel\(provider\)/);
  const definition = automation.match(/function integrationIdentityLabel\(provider\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(definition, 'integration identity label helper exists');
  const label = new Function(`${definition}; return integrationIdentityLabel;`)();
  assert.equal(label('gemini'), '마지막 시험 응답 모델');
  assert.equal(label('openrouter'), '마지막 시험 응답 모델');
  assert.equal(label('facebook'), '연결 계정');
  assert.match(automation, /function connectionLight\(status\).*마지막 연결 시험 성공.*연결 시험 기록 없음/);
});

test('EXAONE test model uses the provider documented model ID', () => {
  assert.match(router, /exaone:\s*'k-exaone'/);
  assert.match(testPage, /exaone:'k-exaone'/);
});

test('admin text routes and beta generation prefer the currently reliable provider', () => {
  assert.match(contentAdmin, /PRODUCTION_TEXT_ORDER\s*=\s*\['groq',\s*'cloudflare',\s*'openrouter'\]/);
  assert.match(contentAdmin, /PRODUCTION_TEXT_MODELS:[\s\S]*openrouter:\s*'nvidia\/nemotron-3-ultra-550b-a55b:free'[\s\S]*groq:\s*'openai\/gpt-oss-120b'/);
  assert.match(contentAdmin, /PRODUCTION_TEXT_MODELS:[\s\S]*cloudflare:\s*'@cf\/meta\/llama-3\.3-70b-instruct-fp8-fast'/);
  assert.match(contentAdmin, /configuredRoleOrder\(service,roleForTask\(task.taskName,selectedOrder\),selectedOrder\)/);
  assert.match(contentAdmin, /order:configuredOrder,progress,record:/);
  assert.match(betaRunner, /BETA_TEXT_ORDER:[\s\S]*=\s*\['groq','cloudflare','openrouter'\]/);
  assert.match(betaRunner, /BETA_TEXT_MODELS:[\s\S]*openrouter:'nvidia\/nemotron-3-ultra-550b-a55b:free'[\s\S]*groq:'openai\/gpt-oss-120b'/);
  assert.match(betaRunner, /BETA_TEXT_MODELS:[\s\S]*cloudflare:'@cf\/meta\/llama-3\.3-70b-instruct-fp8-fast'/);
  assert.match(betaRunner, /configuredRoleOrder\(service,'beta_bot_content',BETA_TEXT_ORDER\)/);
  assert.match(betaRunner, /load:loadAi,validate,order,/);
});

test('pending topic rewrite does not send unpublished data to a provider', () => {
  const action = contentAdmin.slice(contentAdmin.indexOf("if (action === 'topics-rewrite')"), contentAdmin.indexOf("if (action === 'topics-save')"));
  assert.doesNotMatch(action, /await runAi\(|requestAi\(/);
  assert.match(action, /return fail\(/);
});

test('topic scheduler can generate candidates but never approves one without a human', () => {
  const scheduler = contentAdmin.match(/async function runTopicSchedule\(\) \{[\s\S]*?\n\}/)?.[0] || '';
  assert.ok(scheduler, 'topic scheduler exists');
  assert.match(scheduler, /generatedCandidates/);
  assert.match(scheduler, /automaticApprovalDisabled/);
  assert.doesNotMatch(scheduler, /approveScheduledTopic\([^\n]*true\)/);
  assert.doesNotMatch(scheduler, /\.eq\('status', 'pending'\)[\s\S]*?approveScheduledTopic/);
});

test('AI review instructions match the deployed human approval policy', () => {
  assert.match(indexHtml, /후보는 운영자가 검토하고 승인해야 공개됩니다/);
  assert.match(indexHtml, /자동 승인과 무인 공개는 비활성화되어 있습니다/);
  assert.doesNotMatch(indexHtml, /자동 승인될 수 있습니다|자동 승인 안내:|자동 승인 대상에서 제외/);
});

test('admin navigation does not present hard-coded counts before Supabase data loads', () => {
  assert.match(indexHtml, /id="navTopicSuggestionCount" aria-label="불러오는 중">—</);
  assert.match(indexHtml, /id="navOpenTalkCount" aria-label="불러오는 중">—</);
  assert.match(indexHtml, /class="nav-alert" aria-label="불러오는 중">—</);
  assert.match(indexHtml, /data-admin-page="inquiries"[\s\S]{0,100}<b aria-label="불러오는 중">—<\/b>/);
  assert.match(indexHtml, /data-admin-page="partnerships"[\s\S]{0,100}<b aria-label="불러오는 중">—<\/b>/);
});

test('AI comparison UI labels the exact models sent by the Edge Function', () => {
  assert.match(contentAdmin, /openrouter: 'nvidia\/nemotron-3\.5-lightning:free'/);
  assert.match(testPage, /openrouter:'nvidia\/nemotron-3\.5-lightning:free'/);
  assert.doesNotMatch(testPage, /nvidia\/nemotron-3-ultra-550b-a55b:free/);
  assert.match(testPage, /gemini:'gemini-3\.5-flash'/);
  assert.match(testPage, /cloudflare:'@cf\/meta\/llama-3\.3-70b-instruct-fp8-fast'/);
});

test('API role tests reject incomplete JSON schemas and retain valid empty topic lists', async () => {
  const { validateApiRoleTestOutput } = await apiRoleValidationRuntime;
  const topic = { sourceTitle: '자료', question: '무엇을 선택할까?', decisionMaker: '주최자', choiceA: 'A', choiceB: 'B', reason: '가치 비교' };
  assert.deepEqual(validateApiRoleTestOutput('topic_selection', { topics: [] }), { topics: [] });
  assert.deepEqual(validateApiRoleTestOutput('topic_selection', { topics: [topic] }), { topics: [topic] });
  assert.throws(() => validateApiRoleTestOutput('topic_selection', { topics: [{ ...topic, sourceTitle: undefined }] }), /sourceTitle 검증/);
  const malformedKey = { ...topic, '/sourceTitle': topic.sourceTitle };
  delete malformedKey.sourceTitle;
  assert.throws(() => validateApiRoleTestOutput('topic_selection', { topics: [malformedKey] }), /sourceTitle 검증/);
  assert.throws(() => validateApiRoleTestOutput('topic_selection', { topics: [topic, topic, topic, topic] }), /최대 3개/);
  assert.throws(() => validateApiRoleTestOutput('social_draft', { facebook: '본문', instagram: '' }), /instagram 검증/);
  assert.throws(() => validateApiRoleTestOutput('naver_edit', { title: '제목', body: '본문' }), /editorNotes 검증/);
});

test('API role test marks schema validation as invalid response and logs provider usage on post-response failure', () => {
  assert.match(contentAdmin, /output = validateApiRoleTestOutput\(role, output\)/);
  assert.match(contentAdmin, /failureUsage\?\.inputTokens \?\? tokenUsage\.inputTokens/);
  assert.match(contentAdmin, /failureUsage\?\.outputTokens \?\? tokenUsage\.outputTokens/);
  assert.match(contentAdmin, /normalizeAiCallFailure\(provider as Provider,error\)/);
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

test('production social draft requires usable text for every channel', async () => {
  const start = contentAdmin.indexOf('async function generate(input:');
  const end = contentAdmin.indexOf('async function loadAi(', start);
  const generate = contentAdmin.slice(start, end)
    .replace('input: Record<string, unknown>', 'input')
    .replace('publicInput?: Record<string, unknown> | null', 'publicInput')
    .replace(' as Record<string, unknown>', '')
    .replace('progress?: (event:any)=>void', 'progress')
    .replace('value:any', 'value')
    .replace('value: unknown', 'value');
  const platforms = ['instagram', 'facebook', 'naver_blog'];
  for (const badDraft of [{ title: {}, body: '본문' }, { title: '제목', body: '  ' }, null]) {
    const parsed = Object.fromEntries(platforms.map(platform => [platform, { title: '제목', body: '본문' }]));
    parsed.instagram = badDraft;
    await assert.rejects(runInNewContext(generate + '\ngenerate({}, {title:"공개 가상 자료"})', {
      platforms,
      PRODUCTION_TEXT_ORDER: [], HYDROGEN_TEXT_ORDER: [], HYDROGEN_PRODUCTION_ENABLED: false,
      promptFor: () => 'fixture',
      redactTextFieldsForAi: value => value,
      runAi: async (_, validate) => { validate(parsed); return { parsed }; }
    }), /플랫폼 초안 누락/);
  }
});

test('AI router records timeouts during response body reads before using fallback', async () => {
  const { routeAi } = await routerRuntime;
  const failures = [];
  const result = await routeAi({ prompt: 'synthetic fixture', timeoutMs: 10 }, {
    order: ['openrouter', 'groq'],
    load: async () => ({ credentials: { apiKey: 'fixture' } }),
    record: async (_, error, __, telemetry) => {
      if (error) failures.push(telemetry.errorKind);
    },
    fetcher: async (endpoint, { signal }) => {
      if (endpoint.includes('openrouter.ai')) {
        return { ok: true, json: () => new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        }) };
      }
      return new Response('{"choices":[{"message":{"content":"{\\"ok\\":true}"}}]}');
    }
  });
  assert.equal(result.provider, 'groq');
  assert.deepEqual(failures, ['network_or_timeout']);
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

test('Groq GPT-OSS requests JSON object mode and parses it without a live provider call', async () => {
  const { requestAi } = await routerRuntime;
  let requestBody;
  const result = await requestAi('groq', { apiKey: 'fixture-key', model: 'openai/gpt-oss-120b' }, {
    prompt: 'synthetic fixture', maxTokens: 25
  }, async (endpoint, init) => {
    assert.equal(new URL(endpoint).hostname, 'api.groq.com');
    requestBody = JSON.parse(init.body);
    return new Response(JSON.stringify({
      choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }]
    }), { status: 200 });
  });

  assert.deepEqual(requestBody.response_format, { type: 'json_object' });
  assert.deepEqual(result.parsed, { ok: true });
});

test('AI router records privacy-minimized usage metadata for each provider attempt', async () => {
  const { routeAi } = await routerRuntime;
  const events = [];
  const result = await routeAi({ taskName: 'topic_generation', prompt: 'synthetic private prompt', maxTokens: 30 }, {
    order: ['openrouter', 'groq'],
    load: async (provider) => ({ credentials: { apiKey: `${provider}-test-key` } }),
    record: async (provider, error, model, telemetry) => events.push({ provider, model, ...telemetry }),
    fetcher: async (endpoint) => endpoint.includes('openrouter.ai')
      ? new Response(JSON.stringify({ error: { message: 'raw provider error must not be persisted' } }), { status: 429 })
      : new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }], usage: { prompt_tokens: 17, completion_tokens: 11 } }), { status: 200 })
  });

  assert.equal(result.provider, 'groq');
  assert.deepEqual(events.map(({ provider, task, outcome, errorKind, isFallback, inputTokens, outputTokens }) =>
    [provider, task, outcome, errorKind, isFallback, inputTokens, outputTokens]), [
    ['openrouter', 'topic_generation', 'failure', 'rate_limited', false, null, null],
    ['groq', 'topic_generation', 'success', null, true, 17, 11]
  ]);
  assert.ok(events.every(({ latencyMs }) => Number.isInteger(latencyMs) && latencyMs >= 0));
  assert.ok(events.every((event) => !('prompt' in event) && !('output' in event) && !('error' in event)));
});

test('AI router distinguishes truncated output from schema validation failures', async () => {
  const { routeAi } = await routerRuntime;
  const events = [];
  await assert.rejects(routeAi({ taskName: 'topic_generation', prompt: 'synthetic fixture' }, {
    order: ['groq', 'openrouter'],
    load: async () => ({ credentials: { apiKey: 'fixture' } }),
    fetcher: async (url) => new Response(JSON.stringify({
      choices: [{ finish_reason: String(url).includes('groq.com') ? 'length' : 'stop', message: { content: '{"ok":true}' } }]
    }), { status: 200 }),
    validate: () => { throw new Error('필드 길이 오류'); },
    record: async (_provider, _error, _model, telemetry) => { events.push(telemetry.errorKind); }
  }));
  assert.deepEqual(events, ['invalid_response', 'validation_error']);
});

test('Hydrogen candidate test is fixed-input and allowlisted without changing production routing', async () => {
  const { createAiUsageEvent } = await import('../supabase/functions/_shared/ai-telemetry.ts');
  const event = createAiUsageEvent({provider:'gemini',model:'gemini-4-hydrogen',task:'role_topic_selection',outcome:'success',latencyMs:1,inputTokens:1000,outputTokens:1000});
  assert.equal(event.estimated_cost_usd, 0.009);
  const route = contentAdmin.slice(contentAdmin.indexOf("if (action === 'api-role-test')"), contentAdmin.indexOf("if(action==='ai-fallback-test')"));
  assert.match(route, /body\.model === 'gemini-4-hydrogen' && provider === 'gemini'/);
  assert.match(route, /\['topic_selection','social_draft','naver_edit','news_review'\]\.includes\(role\)/);
  assert.match(route, /if \(body\.model && !hydrogenTest\) return fail/);
  assert.match(route, /const testInput = hydrogenTest/);
  assert.match(route, /thinkingConfig:\{thinkingLevel:'LOW'\}/);
  assert.match(contentAdmin, /PRODUCTION_TEXT_ORDER = \['groq', 'cloudflare', 'openrouter'\]/);
});

test('Groq-first route tries Cloudflare before OpenRouter after a provider or schema failure', async () => {
  const { routeAi } = await routerRuntime;
  const order = ['groq', 'cloudflare', 'openrouter'];
  const attempted = [];
  const recorded = [];
  const result = await routeAi({ taskName: 'topic_rewrite', prompt: 'synthetic rewrite fixture', maxTokens: 40 }, {
    order,
    load: async (provider) => ({ credentials: {
      apiKey: `${provider}-test-key`,
      accountId: provider === 'cloudflare' ? 'a'.repeat(32) : undefined,
      model: {
        groq: 'openai/gpt-oss-120b',
        cloudflare: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
        openrouter: 'nvidia/nemotron-3-ultra-550b-a55b:free'
      }[provider]
    } }),
    record: async (provider, error, model, telemetry) => recorded.push({ provider, failed: Boolean(error), model, ...telemetry }),
    fetcher: async (endpoint, init) => {
      const host = new URL(endpoint).hostname;
      const provider = host === 'api.groq.com' ? 'groq' : host === 'api.cloudflare.com' ? 'cloudflare' : 'openrouter';
      attempted.push(provider);
      if (provider === 'cloudflare') return new Response(JSON.stringify({ success: false, errors: [{ message: 'synthetic upstream failure' }] }), { status: 503 });
      const content = provider === 'groq'
        ? '{"intro":"ready","forText":"","againstText":"balanced"}'
        : '{"intro":"ready","forText":"balanced option A","againstText":"balanced option B"}';
      return new Response(JSON.stringify(provider === 'groq'
        ? { choices: [{ finish_reason: 'stop', message: { content } }] }
        : { choices: [{ finish_reason: 'stop', message: { content } }], usage: { prompt_tokens: 12, completion_tokens: 18 } }), { status: 200 });
    },
    validate: (value) => {
      if (!value.intro || !value.forText || !value.againstText) throw new Error('required field missing');
    }
  });

  assert.deepEqual(attempted, order);
  assert.equal(result.provider, 'openrouter');
  assert.deepEqual(recorded.map(({ provider, outcome, isFallback }) => [provider, outcome, isFallback]), [
    ['groq', 'failure', false], ['cloudflare', 'failure', true], ['openrouter', 'success', true]
  ]);
});

test('route accepts a valid Cloudflare response and does not call the final fallback', async () => {
  const { routeAi } = await routerRuntime;
  const attempted = [];
  const result = await routeAi({ taskName: 'topic_generation', prompt: 'synthetic topic', maxTokens: 40 }, {
    order: ['groq', 'cloudflare', 'openrouter'],
    load: async (provider) => ({ credentials: {
      apiKey: `${provider}-test-key`,
      accountId: provider === 'cloudflare' ? 'b'.repeat(32) : undefined,
      model: provider === 'cloudflare' ? '@cf/meta/llama-3.3-70b-instruct-fp8-fast' : 'openai/gpt-oss-120b'
    } }),
    record: async () => {},
    fetcher: async (endpoint) => {
      const host = new URL(endpoint).hostname;
      attempted.push(host === 'api.groq.com' ? 'groq' : host === 'api.cloudflare.com' ? 'cloudflare' : 'openrouter');
      if (host === 'api.groq.com') return new Response(JSON.stringify({ error: { message: 'synthetic failure' } }), { status: 503 });
      return new Response(JSON.stringify({ success: true, result: { response: '{"ok":true}' }, usage: { prompt_tokens: 12, completion_tokens: 4 } }), { status: 200 });
    },
    validate: (value) => { if (value.ok !== true) throw new Error('unexpected output'); }
  });

  assert.deepEqual(attempted, ['groq', 'cloudflare']);
  assert.equal(result.provider, 'cloudflare');
  assert.equal(result.parsed.ok, true);
});

test('AI router retains provider usage counts when a successful HTTP response has invalid JSON', async () => {
  const { routeAi } = await routerRuntime;
  let recorded;
  await assert.rejects(routeAi({ taskName: 'topic_generation', prompt: 'synthetic input' }, {
    order: ['openrouter'],
    load: async () => ({ credentials: { apiKey: 'test-key', model: 'nvidia/nemotron-3.5-lightning:free' } }),
    record: async (_provider, _error, _model, telemetry) => { recorded = telemetry; },
    fetcher: async () => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'not a JSON object' } }], usage: { prompt_tokens: 23, completion_tokens: 8 } }), { status: 200 })
  }));
  assert.equal(recorded.outcome, 'failure');
  assert.equal(recorded.errorKind, 'invalid_response');
  assert.equal(recorded.inputTokens, 23);
  assert.equal(recorded.outputTokens, 8);
});

test('AI usage telemetry migration is private, append-only, and bounds admin summaries', () => {
  const tableSql = telemetryMigration.match(/create table(?: if not exists)? public\.ai_usage_events\s*\(([\s\S]*?)\);/i)?.[1] || '';
  assert.ok(tableSql, 'usage event table is defined');
  assert.match(tableSql, /provider text/);
  assert.match(tableSql, /model text/);
  assert.match(tableSql, /task text[\s\S]*?check[\s\S]*?role_topic_selection/);
  assert.match(tableSql, /community_comment_review/);
  assert.match(tableSql, /latency_ms integer/);
  assert.match(tableSql, /input_tokens bigint/);
  assert.match(tableSql, /output_tokens bigint/);
  assert.match(tableSql, /estimated_cost_usd numeric/);
  assert.match(tableSql, /outcome = 'failure' and error_kind is not null/);
  assert.doesNotMatch(tableSql, /prompt|response_body|member_id|user_id|ip_address|user_agent/i);
  assert.match(telemetryMigration, /alter table public\.ai_usage_events enable row level security/i);
  assert.match(telemetryMigration, /cron\.schedule\(\s*'siseon-ai-usage-cleanup',[\s\S]*delete from public\.ai_usage_events where created_at < now\(\) - interval '90 days'/i);
  assert.match(telemetryMigration, /create policy ai_usage_events_admin_read[\s\S]*?public\.is_siseon_admin\(\)/i);
  assert.match(telemetryMigration, /grant select on public\.ai_usage_events to authenticated/i);
  assert.match(telemetryMigration, /grant insert on public\.ai_usage_events to service_role/i);
  assert.match(telemetryMigration, /create or replace function public\.admin_ai_usage_summary/i);
  assert.match(telemetryMigration, /percentile_cont\(0\.50\)/i);
  assert.match(telemetryMigration, /percentile_cont\(0\.95\)/i);
  assert.match(telemetryMigration, /interval '90 days'/i);
  assert.match(telemetryMigration, /grant execute on function public\.admin_ai_usage_summary[\s\S]*?to service_role/i);
});

test('AI telemetry stores only allowlisted metadata and estimates only priced text models', async () => {
  const { createAiUsageEvent, recordAiUsage } = await telemetryRuntime;
  assert.equal(typeof createAiUsageEvent, 'function');
  const usageInput = {
    provider: 'groq', model: 'openai/gpt-oss-120b', task: 'topic_generation', outcome: 'success',
    latencyMs: 1234, inputTokens: 1000, outputTokens: 500, errorKind: null, isFallback: true
  };
  const event = createAiUsageEvent({
    ...usageInput,
    prompt: 'never persist this', output: 'never persist this either'
  });
  assert.equal(event.provider, 'groq');
  assert.equal(event.task, 'topic_generation');
  assert.equal(event.estimated_cost_usd, 0.000685);
  assert.equal(event.pricing_version, '2026-12-15');
  assert.equal(event.is_fallback, true);
  assert.ok(!['prompt','output','error','rawError'].some((key) => key in event));
  assert.doesNotMatch(JSON.stringify(event), /never persist|raw error/i);
  const unpricedEvent = createAiUsageEvent({ provider: 'exaone', model: 'k-exaone', task: 'topic_generation', outcome: 'success', latencyMs: 1, inputTokens: null, outputTokens: null });
  assert.equal(unpricedEvent.estimated_cost_usd, null);
  assert.equal(unpricedEvent.pricing_version, null);
  const lunaEvent = createAiUsageEvent({ provider:'openai', model:'gpt-6-luna', task:'role_topic_selection', outcome:'success', latencyMs:1, inputTokens:1000, outputTokens:500 });
  assert.equal(lunaEvent.estimated_cost_usd, 0.00035);
  const astraEvent = createAiUsageEvent({ provider:'openai', model:'gpt-6.2-astra', task:'image_review', outcome:'success', latencyMs:1, inputTokens:1000, outputTokens:500 });
  assert.equal(astraEvent.estimated_cost_usd, 0.028);
  const imageEvent = createAiUsageEvent({ provider: 'openai', model: 'gpt-image-2.5-flare', task: 'image_generation', outcome: 'success', latencyMs: 1, inputTokens: 15, outputTokens: 40 });
  assert.equal(imageEvent.estimated_cost_usd, null);
  assert.equal(imageEvent.pricing_version, null);
  const freeWithoutUsage = createAiUsageEvent({ provider: 'openrouter', model: 'nvidia/nemotron-3-ultra-550b-a55b:free', task: 'topic_generation', outcome: 'failure', latencyMs: 1, inputTokens: null, outputTokens: null });
  assert.equal(freeWithoutUsage.estimated_cost_usd, 0);
  assert.equal(freeWithoutUsage.pricing_version, '2026-12-15');

  const inserted = [];
  assert.equal(await recordAiUsage({ from: () => ({ insert: async (row) => { inserted.push(row); return { error: null }; } }) }, usageInput), true);
  assert.equal(inserted.length, 1);
  assert.deepEqual(inserted[0], event);
  assert.equal(await recordAiUsage({ from: () => ({ insert: async () => ({ error: new Error('secret-like provider text') }) }) }, usageInput), false);
});

test('image usage fields are not mistaken for text token counts or priced as text', async () => {
  const { extractImageUsage, createAiUsageEvent } = await telemetryRuntime;
  assert.deepEqual(extractImageUsage({ usage: { input_tokens: 100, output_tokens: 200 } }), { inputTokens: 100, outputTokens: 200 });
  assert.deepEqual(extractImageUsage({ usage: { image_count: 1, output_tokens: 200 } }), { inputTokens: null, outputTokens: null });
  assert.match(contentAdmin, /tokenUsage=extractImageUsage\(result\)/);
});

test('production text routes record fixed task labels for admin and beta generation', () => {
  assert.match(contentAdmin, /from '\.\.\/\_shared\/ai-telemetry\.ts'/);
  assert.match(contentAdmin, /recordAiUsage\(service,\s*\{provider,model,\.\.\.telemetry\}\)/);
  assert.match(contentAdmin, /taskName:'social_draft'/);
  assert.match(contentAdmin, /taskName:'topic_generation'/);
  assert.match(contentAdmin, /taskName:'topic_news_screen'/);
  assert.match(betaRunner, /from '\.\.\/\_shared\/ai-telemetry\.ts'/);
  assert.match(betaRunner, /taskName:'beta_bot_content'/);
  assert.match(betaRunner, /recordAiUsage\(service,\s*\{provider,model,\.\.\.telemetry\}\)/);
});

test('social draft instructions do not promise web search on the production text route', () => {
  const prompt = contentAdmin.match(/function promptFor\([\s\S]*?(?=\nfunction openAiImagePayload)/)?.[0] || '';
  assert.ok(prompt);
  assert.match(contentAdmin, /const PRODUCTION_TEXT_ORDER = \['groq', 'cloudflare', 'openrouter'\]/);
  assert.match(prompt, /입력된 출처만 참고하고, 입력에 없는 자료나 출처를 추가하지 않는다/);
  assert.doesNotMatch(contentAdmin, /runAi\(\{prompt:promptFor\(input\),search:true/);
  assert.doesNotMatch(prompt, /웹 검색으로 확인되는 자료/);
});

test('runtime AI usage does not overwrite the integration connection test state', () => {
  const adminRecorder = contentAdmin.match(/async function runAi\([\s\S]*?\n\}/)?.[0] || '';
  const betaRecorder = betaRunner.match(/async function runAi\([\s\S]*?\n\}/)?.[0] || '';
  assert.ok(adminRecorder);
  assert.ok(betaRecorder);
  for (const recorder of [adminRecorder,betaRecorder]) {
    assert.match(recorder, /recordAiUsage\(service/);
    assert.match(recorder, /\.update\(\{\s*cooldown_until:/);
    assert.doesNotMatch(recorder, /last_tested_at|account_label|status:error/);
    assert.doesNotMatch(recorder, /\.upsert\(/);
  }
});

test('direct provider calls record timing and usage without retaining response or failure text', async () => {
  const { trackAiCall, normalizeAiCallFailure } = await telemetryRuntime;
  const events = [];
  const client = { from: () => ({ insert: async (event) => { events.push(event); return { error: null }; } }) };
  const response = await trackAiCall(client, { provider: 'gemini', model: 'gemini-3.5-flash-lite', task: 'role_topic_selection' }, async () => ({
    candidates: [{ content: { parts: [{ text: 'generated answer must not be saved' }] } }],
    usageMetadata: { promptTokenCount: 21, candidatesTokenCount: 13 }
  }));
  assert.match(response.candidates[0].content.parts[0].text, /generated answer/);
  assert.equal(events[0].input_tokens, 21);
  assert.equal(events[0].output_tokens, 13);
  assert.doesNotMatch(JSON.stringify(events[0]), /generated answer/);

  await assert.rejects(trackAiCall(client, { provider: 'openrouter', model: 'nvidia/nemotron-3.5-lightning:free', task: 'role_topic_selection' }, async () => {
    throw new Error('HTTP 429 private submitted text and secret-like detail');
  }));
  assert.equal(events[1].error_kind, 'rate_limited');
  assert.equal(events[1].outcome, 'failure');
  assert.doesNotMatch(JSON.stringify(events[1]), /private submitted text|secret-like detail/);
  assert.equal(normalizeAiCallFailure('gemini', new Error('Gemini API request failed (HTTP 429)')), 'rate_limited');
  assert.equal(normalizeAiCallFailure('openrouter', new Error('OpenRouter: 생성 결과 형식을 확인하지 못했습니다.')), 'invalid_response');
  assert.match(contentAdmin, /normalizeAiCallFailure\(provider as Provider,error\)/);
});

test('admin direct AI routes classify rewrite, connection, role, image generation, and image review events', () => {
  assert.match(contentAdmin, /import \{[^}]*trackAiCall[^}]*recordAiUsage[^}]*\} from '\.\.\/\_shared\/ai-telemetry\.ts'/);
  assert.match(contentAdmin, /taskName:'topic_rewrite'/);
  assert.match(contentAdmin, /taskName:'connection_test'/);
  for (const task of ['role_topic_selection','role_social_draft','role_naver_edit','role_image_generate','role_image_review']) {
    assert.match(contentAdmin, new RegExp(`['"]${task}['"]`));
  }
  assert.match(contentAdmin, /recordAiUsage\(service,\s*\{provider,model,task:taskName,[\s\S]{0,180}outcome:'success'/);
  assert.match(contentAdmin, /trackAiCall\(service,[\s\S]{0,160}task:'image_generation'/);
  assert.match(contentAdmin, /trackAiCall\(service,[\s\S]{0,160}task:'image_review'/);
});

test('AI usage summary action is admin-only and accepts only 7, 30, or 90 days', () => {
  const guard = contentAdmin.indexOf("actor = await requireAdmin(request)");
  const action = contentAdmin.indexOf("if (action === 'ai-usage-summary')");
  assert.ok(guard >= 0 && action > guard, 'summary route appears only after the admin guard');
  const route = contentAdmin.slice(action, action + 1400);
  assert.match(route, /\[7,30,90\]/);
  assert.match(route, /admin_ai_usage_summary/);
  assert.match(route, /p_since/);
  assert.match(route, /p_until/);
  assert.match(route, /rows:\s*data\s*\|\|\s*\[\]/);
});

test('content-admin exposes only approved-topic reads and the scheduler-secret route before the admin guard', () => {
  const handler = contentAdmin.slice(contentAdmin.indexOf('async function handle(request: Request)'));
  const actionStart = handler.indexOf('const action = body.action;');
  const guard = handler.indexOf('actor = await requireAdmin(request)');
  assert.ok(actionStart >= 0 && guard > actionStart);
  const preGuard = handler.slice(actionStart, guard);
  const publicActions = [...preGuard.matchAll(/if \(action === '([^']+)'\)/g)].map((match) => match[1]);
  assert.deepEqual(publicActions, ['topics-public', 'topic-scheduler-tick']);
  assert.match(preGuard, /x-scheduler-secret/);
  assert.match(preGuard, /provided !== expected/);
  assert.match(contentAdmin, /service\.auth\.getUser\(token\)/);
  assert.match(contentAdmin, /role\?\.role !== 'admin'/);
});

test('hidden topics are admin-only in listings and use the atomic audited visibility RPC', () => {
  const handler = contentAdmin.slice(contentAdmin.indexOf('async function handle(request: Request)'));
  const guard = handler.indexOf('actor = await requireAdmin(request)');
  const listAction = handler.indexOf("if (action === 'topics-list')");
  const manageAction = handler.indexOf("if (action === 'topics-manage')");
  assert.ok(listAction > guard && manageAction > guard, 'hidden topic tools stay behind the admin guard');
  const listRoute = handler.slice(listAction, handler.indexOf("if (action === 'topics-discover')", listAction));
  assert.match(listRoute, /\.eq\('status', 'hidden'\)/);
  assert.match(listRoute, /hidden:\s*hidden\s*\|\|\s*\[\]/);
  const manageRoute = handler.slice(manageAction, handler.indexOf("if (action === 'topics-review')", manageAction));
  assert.match(manageRoute, /service\.rpc\('admin_set_topic_visibility'/);
  assert.match(manageRoute, /p_actor:\s*actor\.id/);
  assert.match(manageRoute, /p_note:\s*note/);
  assert.match(automation, /hiddenMapped/);
  assert.match(automation, /managementAction, note/);
  assert.match(app, /data-poll-management="hide"/);
  assert.match(app, /data-poll-management="restore-hidden"/);
  assert.match(app, /기존 표와 데이터는 보존/);
});

test('AI usage settings panel exposes bounded periods and labels connection tests separately', () => {
  const apiSettings = automation.slice(automation.indexOf('async function renderApiSettings()'));
  assert.match(apiSettings, /AI 사용 현황/);
  assert.match(apiSettings, /<option value="7">최근 7일<\/option>/);
  assert.match(apiSettings, /<option value="30" selected>최근 30일<\/option>/);
  assert.match(apiSettings, /<option value="90">최근 90일<\/option>/);
  assert.match(apiSettings, /실제 호출 시도별/);
  assert.match(automation, /추정 비용은 공개 단가 기준이며 실제 청구액은 계정 요금제·무료 할당량에 따라 다를 수 있습니다/);
  assert.match(apiSettings, /마지막 확인/);
  assert.match(apiSettings, /운영 설정 ON/);
  assert.match(apiSettings, /마지막 연결 시험 성공/);
  assert.match(apiSettings, /data-ai-usage-days.*addEventListener/);
  assert.match(apiSettings, /void loadAiUsageSummary\(30\)/);
  assert.match(indexHtml, /content-automation\.js\?v=ai-fixed-model-fields-20261216/);
});

test('social image generation and review direct provider calls are wrapped for telemetry', () => {
  const generator = contentAdmin.match(/async function generateSocialImage\([\s\S]*?\n\}/)?.[0] || '';
  const reviewer = contentAdmin.match(/async function reviewSocialImage\([\s\S]*?\n\}/)?.[0] || '';
  assert.match(generator, /trackAiCall\(service,[\s\S]*?task:'image_generation'/);
  assert.match(reviewer, /task:'image_review'/);
  assert.match(reviewer, /trackAiCall\(service/);
  assert.match(reviewer, /isFallback:true/);
  assert.match(contentAdmin, /taskName:'social_draft'/);
  assert.match(contentAdmin, /taskName:'connection_test'/);
});

test('AI usage rows distinguish unknown cost and tokens and escape model labels', () => {
  const definition = automation.match(/function renderAiUsageSummaryRow\(row\) \{[\s\S]*?\n\}/)?.[0];
  const labels = automation.match(/const aiUsageTaskLabels = \{[\s\S]*?\n\};/)?.[0];
  assert.ok(definition, 'AI usage row renderer exists');
  assert.ok(labels, 'AI usage task labels exist');
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' })[char]);
  const render = new Function('esc', `${labels};${definition}; return renderAiUsageSummaryRow;`)(escapeHtml);
  const row = render({task:'topic_generation',provider:'groq',model:'<test-model>',attempts:4,success_rate:75,p50_latency_ms:120,p95_latency_ms:300,input_tokens:null,output_tokens:20,estimated_cost_usd:null});
  assert.match(row, /안건 후보 생성/);
  assert.match(row, /&lt;test-model&gt;/);
  assert.match(row, /미제공/);
  assert.match(row, /산정 불가/);
  assert.match(row, /75%/);
  assert.match(row, /120 ms/);
  assert.doesNotMatch(row, /NaN|undefined/);
});

test('AI usage warning flags repeated production failures but ignores isolated tests', () => {
  const labels = automation.match(/const aiUsageTaskLabels = \{[\s\S]*?\n\};/)?.[0];
  const definition = automation.match(/function renderAiUsageFailureWarning\(rows, days=30\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(definition, 'AI provider warning renderer exists');
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' })[char]);
  const render = new Function('esc', `${labels};${definition}; return renderAiUsageFailureWarning;`)(escapeHtml);
  assert.equal(render([{task:'beta_bot_content',provider:'openrouter',attempts:7,success_rate:0}],7).includes('7회 중 7회 실패'), true);
  assert.equal(render([{task:'beta_bot_content',provider:'groq',attempts:20,success_rate:90}],30), '');
  assert.equal(render([{task:'role_social_draft',provider:'openrouter',attempts:5,success_rate:0}],30), '');
  assert.equal(render([{task:'beta_bot_content',provider:'openrouter',attempts:2,success_rate:0}],30), '');
  assert.equal(render([{task:'beta_bot_content',provider:'openrouter',attempts:3,success_rate:null}],30), '');
  assert.match(render([{task:'topic_generation',provider:'<provider>',attempts:3,success_rate:0}],30), /&lt;provider&gt;/);
});
test('Gemini HTTP failure exposes only status and retry window before Groq',async()=>{
 const {routeAi}=await routerRuntime;
 const events=[];
 const result=await routeAi({prompt:'fixture',taskName:'topic_generation'},{
  order:['gemini','groq'],load:async()=>({credentials:{apiKey:'fixture'}}),record:async()=>{},
  progress:e=>events.push(e),fetcher:async url=>String(url).includes('googleapis')?
    Response.json({error:'private-data'},{status:503,headers:{'retry-after':'90'}}):
    Response.json({choices:[{message:{content:'{"ok":true}'}}]})
 });
 assert.equal(result.provider,'groq');
 assert.equal(events[1].httpStatus,503);
 assert.ok(Date.parse(events[1].retryAt)>Date.now()+80000);
 assert.ok(!JSON.stringify(events).includes('private-data'));
});
test('Gemini wait limits apply only to news and candidates, preserving tighter deadlines',async()=>{
 const {attemptTimeout,routeAi}=await routerRuntime;
 const task={prompt:'fixture',taskName:'topic_news_screen',timeoutMs:60000};
 assert.equal(attemptTimeout('gemini',task),15000);
 assert.equal(attemptTimeout('gemini',{...task,taskName:'topic_generation'}),25000);
 assert.equal(attemptTimeout('groq',task),60000);
 assert.equal(attemptTimeout('gemini',{...task,taskName:'social_draft',timeoutMs:120000}),120000);
 const events=[];
 const result=await routeAi({...task,timeoutMs:10},{
  order:['gemini','groq'],load:async()=>({credentials:{apiKey:'fixture'}}),
  record:async()=>{},progress:e=>events.push(e),
  fetcher:async(url,{signal})=>url.includes('googleapis')?
    new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true})):
    Response.json({choices:[{message:{content:'{"ok":true}'}}]})
 });
 assert.equal(result.provider,'groq');
 assert.deepEqual(events.map(e=>e.status),['started','failed','started','succeeded']);
 assert.match(events[1].reason,/시간 초과/);
});
