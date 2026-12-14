const emailPattern = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const residentNumberPattern = /(?<!\d)\d{6}[- ]?[1-4]\d{6}(?!\d)/g;
const koreanPhonePattern = /(?<!\d)(?:\+?82[- .]?)?0\d{1,2}[- .]?\d{3,4}[- .]?\d{4}(?!\d)/g;
const webLinkPattern = /https?:\/\/[^\s<>"']+/gi;
const accountMentionPattern = /@[A-Z0-9_][A-Z0-9_.-]{1,30}/gi;

/** Redacts common direct identifiers from public text before sending it to an AI provider. */
export function redactPublicTextForAi(value: string): string {
  return String(value ?? '')
    .replace(emailPattern, '[이메일]')
    .replace(residentNumberPattern, '[식별번호]')
    .replace(koreanPhonePattern, '[전화번호]')
    .replace(webLinkPattern, '[링크]')
    .replace(accountMentionPattern, '[계정표시]');
}

/** Redacts identifiers in every string of a JSON-like user-provided AI payload. */
export function redactTextFieldsForAi(value: unknown): unknown {
  if (typeof value === 'string') return redactPublicTextForAi(value);
  if (Array.isArray(value)) return value.map(redactTextFieldsForAi);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactTextFieldsForAi(item)]));
  }
  return value;
}
