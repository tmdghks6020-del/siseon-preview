const requiredTopicFields = ['sourceTitle', 'question', 'decisionMaker', 'choiceA', 'choiceB', 'reason'] as const;

function requireTextFields(value: unknown, fields: readonly string[], label: string) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} 응답은 JSON 객체여야 합니다.`);
  }
  const record = value as Record<string, unknown>;
  for (const field of fields) {
    if (typeof record[field] !== 'string' || !record[field].trim()) {
      throw new Error(`${label} JSON 필수 항목 ${field} 검증에 실패했습니다.`);
    }
  }
}

/** Validate the output contract shown by each administrator API role test. */
export function validateApiRoleTestOutput(role: string, value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('시험 응답은 JSON 객체여야 합니다.');
  }
  const record = value as Record<string, unknown>;

  if (role === 'topic_selection') {
    if (!Array.isArray(record.topics) || record.topics.length > 3) {
      throw new Error('안건 후보는 topics 배열 최대 3개여야 합니다.');
    }
    record.topics.forEach((topic, index) => requireTextFields(topic, requiredTopicFields, `안건 후보 ${index + 1}`));
    return record;
  }
  if (role === 'social_draft') {
    requireTextFields(record, ['facebook', 'instagram'], 'SNS 초안');
    return record;
  }
  if (role === 'naver_edit') {
    requireTextFields(record, ['title', 'body', 'editorNotes'], '네이버 편집');
    return record;
  }
  throw new Error('지원하지 않는 텍스트 시험 역할입니다.');
}
