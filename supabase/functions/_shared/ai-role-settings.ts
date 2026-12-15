import type { Provider } from './ai-router.ts';

export const ROLE_MODELS = {
  gemini:'gemini-4-hydrogen',
  groq:'openai/gpt-oss-120b',
  cloudflare:'@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  openrouter:'nvidia/nemotron-3-ultra-550b-a55b:free'
} as const;
export type TextProvider = keyof typeof ROLE_MODELS;
const standard = ['groq','cloudflare','openrouter'] as const;
const publicText = ['gemini',...standard] as const;
export const ROLE_SETTINGS = {
  public_news_screen:{label:'공개 뉴스 선별',order:['gemini','groq']},
  public_topic_generation:{label:'공개 뉴스 안건 생성',order:publicText},
  editorial_topic_generation:{label:'관리자·커뮤니티 소재 생성',order:standard},
  community_comment_review:{label:'공개 댓글 검토',order:standard},
  topic_rewrite:{label:'안건 재작성',order:standard},
  public_social_draft:{label:'공개 안건 홍보·블로그 초안',order:publicText},
  editorial_social_draft:{label:'기타 홍보·블로그 초안',order:standard},
  beta_bot_content:{label:'베타 커뮤니티 작성',order:standard}
} as const satisfies Record<string,{label:string;order:readonly TextProvider[]}>;
export type AiRole = keyof typeof ROLE_SETTINGS;
export function isAiRole(value:unknown):value is AiRole {
  return typeof value==='string' && Object.prototype.hasOwnProperty.call(ROLE_SETTINGS,value);
}
export function allowedProvider(role:AiRole,provider:unknown):provider is TextProvider {
  return typeof provider==='string' && (ROLE_SETTINGS[role].order as readonly string[]).includes(provider);
}
export function roleForTask(task:string|undefined,order:readonly Provider[]):AiRole|null {
  if(task==='topic_news_screen') return 'public_news_screen';
  if(task==='topic_generation') return order[0]==='gemini'?'public_topic_generation':'editorial_topic_generation';
  if(task==='social_draft') return order[0]==='gemini'?'public_social_draft':'editorial_social_draft';
  // Card summaries use a dedicated Gemini-only route with the same telemetry task.
  if(task==='topic_rewrite') return order[0]==='gemini'?null:'topic_rewrite';
  if(task==='community_comment_review' || task==='beta_bot_content') return task;
  return null;
}
export function resolveRoleOrder(role:AiRole,preferred:unknown,original:readonly Provider[]):readonly Provider[] {
  if(preferred==null) return original;
  if(!allowedProvider(role,preferred) || !original.includes(preferred)) throw new Error('AI 역할 모델 설정을 확인해 주세요.');
  return [preferred,...original.filter(p=>p!==preferred)];
}
export async function configuredRoleOrder(client:any,role:AiRole|null,original:readonly Provider[]) {
  if(!role) return original;
  const {data,error}=await client.from('ai_role_preferences').select('provider').eq('role',role).maybeSingle();
  if(error) throw new Error('AI 역할 모델 설정을 읽지 못했습니다.');
  return resolveRoleOrder(role,data?.provider,original);
}
export function roleCatalog() {
  return Object.entries(ROLE_SETTINGS).map(([role,setting])=>({
    role,label:setting.label,options:setting.order.map(provider=>({provider,model:ROLE_MODELS[provider]}))
  }));
}
