import type { AiAttemptTelemetry, AiUsageTask, Provider } from './ai-router.ts';

type TelemetryProvider = Provider | 'gemini';
const providers: readonly TelemetryProvider[] = ['openai','gemini','openrouter','exaone','groq','cloudflare'];
const tasks: readonly AiUsageTask[] = [
  'topic_news_screen','community_comment_review','topic_generation','topic_rewrite','social_draft','blog_edit',
  'image_generation','image_review','beta_bot_content','connection_test',
  'role_topic_selection','role_social_draft','role_naver_edit','role_image_generate','role_image_review'
];
const errorKinds = ['rate_limited','auth_error','billing_error','model_error','rejected','network_or_timeout','invalid_response','provider_error','validation_error'];
const rates: Record<string, { input: number; output: number }> = {
  'openai:gpt-6-luna': { input: 0.1, output: 0.5 },
  'openai:gpt-6.2-astra': { input: 8, output: 40 },
  'gemini:gemini-3.5-flash': { input: 1.5, output: 9 },
  'gemini:gemini-3.5-flash-lite': { input: 0.3, output: 2.5 },
  'gemini:gemini-4-hydrogen': { input: 1.5, output: 7.5 },
  'groq:openai/gpt-oss-120b': { input: 0.33, output: 0.71 },
  'cloudflare:@cf/meta/llama-3.3-70b-instruct-fp8-fast': { input: 0.293, output: 2.253 }
};
const freeModels = new Set(['openrouter:nvidia/nemotron-3-ultra-550b-a55b:free','openrouter:nvidia/nemotron-3.5-lightning:free']);
const unpricedModels = new Set(['openai:gpt-image-1','openai:gpt-image-1-mini','openai:gpt-image-2.5-flare']);
const PRICING_VERSION = '2026-12-15';

function safeCount(...values: unknown[]): number | null {
  const found = values.find(value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);
  return typeof found === 'number' ? found : null;
}

export function extractUsageCounts(data: any) {
  const usage = data?.usageMetadata || data?.usage || data?.result?.usage;
  const candidates = safeCount(usage?.candidatesTokenCount);
  const thoughts = safeCount(usage?.thoughtsTokenCount);
  return {
    inputTokens: safeCount(usage?.input_tokens, usage?.inputTokens, usage?.prompt_tokens, usage?.promptTokenCount, usage?.tokens_in),
    outputTokens: safeCount(usage?.output_tokens, usage?.outputTokens, usage?.completion_tokens,
      candidates === null ? null : candidates + (thoughts ?? 0), usage?.tokens_out)
  };
}

export function createAiUsageEvent(input: any) {
  const provider = String(input?.provider || '');
  const model = String(input?.model || '').trim();
  const task = String(input?.task || '');
  const outcome = input?.outcome;
  const latencyMs = input?.latencyMs;
  if (!providers.includes(provider as TelemetryProvider) || !/^[A-Za-z0-9@._:/-]{1,150}$/.test(model) ||
      !tasks.includes(task as AiUsageTask) || !['success','failure'].includes(outcome) ||
      !Number.isSafeInteger(latencyMs) || latencyMs < 0 || latencyMs > 600000) return null;

  const errorKind = outcome === 'failure'
    ? (errorKinds.includes(input?.errorKind) ? input.errorKind : 'provider_error')
    : null;
  const inputTokens = safeCount(input?.inputTokens);
  const outputTokens = safeCount(input?.outputTokens);
  const modelKey = `${provider}:${model}`;
  const price = rates[modelKey];
  const isFreeModel = freeModels.has(modelKey);
  const estimatedCost = isFreeModel ? 0 : price && !unpricedModels.has(modelKey) && inputTokens !== null && outputTokens !== null
    ? Math.round(((inputTokens || 0) * price.input + (outputTokens || 0) * price.output) / 1_000_000 * 100_000_000) / 100_000_000
    : null;

  return {
    provider, model, task, outcome, error_kind: errorKind, latency_ms: latencyMs,
    input_tokens: inputTokens, output_tokens: outputTokens, estimated_cost_usd: estimatedCost,
    pricing_version: isFreeModel || price && !unpricedModels.has(modelKey) ? PRICING_VERSION : null, is_fallback: input?.isFallback === true
  };
}

export function normalizeAiErrorKind(error: unknown) {
  const value = error as { status?: number; statusCode?: number; message?: string; name?: string };
  const status = Number(value?.status || value?.statusCode || 0);
  const message = String(value?.message || '');
  if (status === 429 || /HTTP\s*429\b/.test(message)) return 'rate_limited';
  if (status === 401 || status === 403 || /HTTP\s*(401|403)\b/.test(message)) return 'auth_error';
  if (status === 402 || /HTTP\s*402\b/.test(message)) return 'billing_error';
  if (status === 404 || /HTTP\s*404\b/.test(message)) return 'model_error';
  if (status === 422) return 'rejected';
  if (/timeout|timed out|network|fetch failed|abort/i.test(message) || value?.name === 'AbortError' || value?.name === 'TimeoutError') return 'network_or_timeout';
  if (/validation|필수 항목|후보 개수/i.test(message)) return 'validation_error';
  if (/JSON|parse|형식|빈 응답|비어 있습니다/i.test(message)) return 'invalid_response';
  return 'provider_error';
}

export async function recordAiUsage(client: any, input: any) {
  const event = createAiUsageEvent(input);
  if (!event) return false;
  try {
    const { error } = await client.from('ai_usage_events').insert(event);
    if (error) {
      console.warn('ai_usage_event_write_failed', { provider: event.provider, task: event.task });
      return false;
    }
    return true;
  } catch {
    console.warn('ai_usage_event_write_failed', { provider: event.provider, task: event.task });
    return false;
  }
}

export async function trackAiCall(client: any, metadata: { provider: TelemetryProvider; model: string; task: AiUsageTask; isFallback?: boolean }, call: () => Promise<any>) {
  const startedAt = Date.now();
  try {
    const response = await call();
    const usage = extractUsageCounts(response);
    await recordAiUsage(client, {
      ...metadata, ...usage, outcome: 'success', errorKind: null,
      latencyMs: Math.max(0, Date.now() - startedAt), isFallback: metadata.isFallback === true
    });
    return response;
  } catch (error) {
    const errorKind = normalizeAiCallFailure(metadata.provider,error);
    await recordAiUsage(client, {
      ...metadata, outcome: 'failure', errorKind, latencyMs: Math.max(0, Date.now() - startedAt),
      inputTokens: null, outputTokens: null, isFallback: metadata.isFallback === true
    });
    throw error;
  }
}

export function normalizeAiCallFailure(provider: TelemetryProvider, error: unknown) {
  const message = String((error as { message?: string })?.message || error || '');
  const statusMatch = message.match(/HTTP\s*(\d{3})/i);
  const normalizedError = statusMatch && !(error as { status?: number })?.status
    ? Object.assign(new Error(message), { status: Number(statusMatch[1]) })
    : error;
  const errorKind = normalizeAiErrorKind(normalizedError);
  if (provider === 'openrouter' && /생성 결과 형식을 확인하지 못했습니다/.test(message)) return 'invalid_response';
  if (/JSON|parse|형식|빈 응답|비어 있습니다|응답이 비어/.test(message)) return 'invalid_response';
  return errorKind;
}

export function extractImageUsage(data: any) {
  const usage=data?.usageMetadata || data?.usage || data?.result?.usage;
  if (usage?.image_count != null || usage?.images_generated != null) return {inputTokens:null,outputTokens:null};
  const inputTokens=safeCount(usage?.input_tokens,usage?.inputTokens,usage?.prompt_tokens,usage?.promptTokenCount,usage?.tokens_in);
  const outputTokens=safeCount(usage?.output_tokens,usage?.outputTokens,usage?.completion_tokens,usage?.candidatesTokenCount,usage?.tokens_out);
  return inputTokens === null && outputTokens === null ? {inputTokens:null,outputTokens:null} : {inputTokens,outputTokens};
}
