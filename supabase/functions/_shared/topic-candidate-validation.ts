import { validateVoteOptions } from './topic-discovery.ts';

type Context = { mode:string; selectedField:string; sourceCount:number };
const text = (value:unknown):string => typeof value === 'string' ? value.trim() :
  Array.isArray(value) ? value.filter((part):part is string=>typeof part === 'string').map(part=>part.trim()).filter(Boolean).join('\n') : '';

// Normalize formatting differences only. Missing factual claims, choices or
// arguments must never be invented to make a draft pass validation.
export function normalizeTopicCandidates(value:unknown, context:Context) {
  const response = value as {candidates?:unknown};
  if (!Array.isArray(response?.candidates) || response.candidates.length > 5) throw new Error('후보 배열은 최대 5개여야 합니다.');
  if (!response.candidates.length && context.mode !== 'news') throw new Error('후보가 비어 있습니다.');
  const accepted:Record<string,unknown>[] = [];
  const rejected:string[] = [];
  for (const [index,raw] of response.candidates.entries()) {
    if (!raw || typeof raw !== 'object') { rejected.push('후보 '+(index+1)+' 객체 형식'); continue; }
    const item:Record<string,unknown> = {...raw};
    item.forText = text(item.forText ?? item.for_text);
    item.againstText = text(item.againstText ?? item.against_text);
    if (!text(item.category) && context.selectedField !== '전체 분야') item.category = context.selectedField;
    if (!text(item.trendingReason)) item.trendingReason = '운영자가 소재와 질문의 적절성을 검토해야 합니다.';
    if (typeof item.isHypothetical !== 'boolean') {
      item.isHypothetical = context.mode === 'fun' || text(item.title).startsWith('[가상 사례]');
      item.editorialReview = (text(item.editorialReview)+' 가정 여부와 사실관계를 운영자가 확인해 주세요.').trim();
    }
    if (!text(item.editorialReview)) item.editorialReview = '운영자가 사실·출처·양쪽 관점의 균형을 확인해야 합니다.';
    if (typeof item.facts === 'string') item.facts = item.facts.split(/\n+/).map(part=>part.replace(/^[-•]\s*/, '').trim()).filter(Boolean);
    if (Array.isArray(item.facts)) item.facts = item.facts.map(text).filter(Boolean);
    if (!Array.isArray(item.headlineRefs) && context.sourceCount === 1 && context.mode !== 'fun') item.headlineRefs = [1];
    if (context.mode === 'fun' && !Array.isArray(item.headlineRefs)) item.headlineRefs = [];
    const missing = ['category','title','intro','forText','againstText'].filter(key=>!text(item[key]));
    if (!Array.isArray(item.facts) || item.facts.length < 2 || item.facts.length > 3) missing.push('facts(2~3개)');
    try {
      item.voteOptions = validateVoteOptions(item.voteOptions);
      if ((item.voteOptions as string[]).length > 5) missing.push('voteOptions(2~5개)');
    } catch { missing.push('voteOptions(2~5개)'); }
    const refs = item.headlineRefs;
    if (!Array.isArray(refs) || (context.mode !== 'fun' && !refs.length) || refs.length > 5 ||
      refs.some(ref=>!Number.isInteger(ref) || ref < 1 || ref > context.sourceCount)) missing.push('headlineRefs');
    if (context.selectedField !== '전체 분야' && item.category !== context.selectedField) missing.push('선택 분야');
    if (item.isHypothetical && (!text(item.title).startsWith('[가상 사례]') || !text(item.intro).split(/[.!?\n]/)[0].includes('가상'))) missing.push('가상 사례 표시');
    if (context.mode === 'fun' && (!item.isHypothetical || !text(item.title).startsWith('[가상 사례]') || !text(item.intro).split(/[.!?\n]/)[0].includes('가상'))) missing.push('가상 사례 표시');
    const first=text(item.forText).length, second=text(item.againstText).length;
    if (Math.min(first,second)<45 || Math.max(first,second)>Math.min(first,second)*2.2) missing.push('양측 이유 길이·균형');
    if (missing.length) { rejected.push('후보 '+(index+1)+' '+[...new Set(missing)].join(', ')); continue; }
    accepted.push(item);
  }
  if (response.candidates.length && !accepted.length) throw new Error('후보 검증 실패 · '+rejected.join(' / '));
  return {candidates:accepted,rejected};
}
