import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { requestAi } from '../supabase/functions/_shared/ai-router.ts';

const source = readFileSync(new URL('../supabase/functions/content-admin/index.ts', import.meta.url), 'utf8');
const start = source.indexOf('function promptFor(');
const end = source.indexOf('function openAiImagePayload(', start);
if (start < 0 || end < 0) throw new Error('운영 프롬프트를 찾지 못했습니다.');
const promptFor = runInNewContext(
  source.slice(start, end).replace('input: Record<string, unknown>', 'input').replace('input.sources as string[]', 'input.sources') + '\npromptFor',
  { clean: (value, limit) => String(value ?? '').trim().slice(0, limit) }
);
const prompt = promptFor({
  title: '가상의 새빛도서관 평일 운영 시간을 연장할까?',
  summary: '평일 폐관을 오후 8시에서 9시로 늦추는 4주 시범 운영을 검토한다. 최종 결정, 예상 방문객 수, 운영비 액수는 발표되지 않았다.',
  forView: '퇴근 뒤 도서관을 이용하기 쉬워진다.',
  againstView: '인력 배치와 운영비를 먼저 검토할 필요가 있다.',
  sources: []
});
const models = [
  { provider: 'groq', model: 'openai/gpt-oss-120b', key: 'GROQ_API_KEY' },
  { provider: 'openrouter', model: 'nvidia/nemotron-3-ultra-550b-a55b:free', key: 'OPENROUTER_API_KEY' }
];
const promptBytes = Buffer.byteLength(prompt, 'utf8');
// Leave room for protocol framing and keep the standard-rate estimate within $0.006.
const maxTokens = Math.min(7000, Math.floor((6000 - (promptBytes + 128) * 0.33) / 0.71));
if (maxTokens < 1) throw new Error('고정 입력이 비교 예산을 초과합니다.');
console.log(JSON.stringify({ promptBytes, maxTokens, models: models.map(({ provider, model }) => ({ provider, model })) }));

if (process.argv.includes('--run-approved')) {
  if (models.some(({ key }) => !process.env[key])) throw new Error('두 공급자의 로컬 환경 변수가 모두 필요합니다.');
  for (const { provider, model, key } of models) {
    const started = Date.now();
    try {
      const result = await requestAi(provider, { model, apiKey: process.env[key] }, { prompt, maxTokens, timeoutMs: 22000, taskName: 'social_draft' });
      const complete = ['instagram', 'facebook', 'naver_blog'].every(channel => {
        const item = result.parsed?.[channel];
        return typeof item?.title === 'string' && item.title.trim() && typeof item?.body === 'string' && item.body.trim();
      });
      if (complete) {
        for (const channel of ['instagram', 'facebook', 'naver_blog']) result.parsed[channel].needsReview = true;
      }
      const groqCostUsd = provider === 'groq' && Number.isInteger(result.usage?.inputTokens) && Number.isInteger(result.usage?.outputTokens)
        ? (result.usage.inputTokens * 0.33 + result.usage.outputTokens * 0.71) / 1_000_000
        : null;
      console.log(JSON.stringify({ provider, model, elapsedMs: Date.now() - started, complete, needsReview: complete, usage: result.usage, groqCostUsd, output: result.parsed }));
    } catch (error) {
      console.log(JSON.stringify({ provider, model, elapsedMs: Date.now() - started, failed: true, status: error?.status ?? null }));
    }
  }
}
