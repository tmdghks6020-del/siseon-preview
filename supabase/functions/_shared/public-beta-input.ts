// Reject malformed context before any external model request.
export function publicBetaTopicIds(context: any): string[] {
  const items = [
    ...(Array.isArray(context?.issuePrompts) ? context.issuePrompts : []),
    ...(Array.isArray(context?.talkPrompts) ? context.talkPrompts : []),
    context?.suggestionPrompt
  ];
  if (!Array.isArray(context?.issuePrompts) || !Array.isArray(context?.talkPrompts) ||
      items.some(item => typeof item?.topicId !== 'string' ||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(item.topicId))) {
    throw new Error('AI 봇 안건 식별자를 확인할 수 없습니다.');
  }
  return [...new Set<string>(items.map(item => item.topicId))];
}

export async function requirePublicBetaTopics(client: any, context: unknown, now = new Date()) {
  const ids = publicBetaTopicIds(context);
  const {data, error} = await client.from('topic_candidates').select('id')
    .in('id', ids).eq('status', 'approved').not('published_at', 'is', null)
    .lte('published_at', now.toISOString()).is('hidden_at', null);
  if (error || (data || []).length !== ids.length) {
    throw new Error('공개 안건을 확인할 수 없어 AI 봇 생성을 중단했습니다.');
  }
}
