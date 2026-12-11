(function (root) {
  async function persistBeforeCommit({ persist, commit, audit }) {
    const result = await persist();
    if (result && result.error) throw result.error;
    if (typeof commit === 'function') await commit(result);
    if (typeof audit === 'function') await audit(result);
    return result;
  }

  function normalizeAdminComments(result) {
    if (result?.error) return null;
    return Array.isArray(result?.data) ? result.data : [];
  }

  function summarizePollIntro(value) {
    const paragraph = String(value ?? '').replace(/\r/g, '').split(/\n+/).map((part) => part.trim()).find(Boolean) || '';
    const firstSentence = paragraph.split(/(?<=[.!?。！？])\s+/u).find(Boolean)?.trim() || paragraph;
    if (firstSentence.length <= 120) return firstSentence;
    const shortened = firstSentence.slice(0, 117);
    const wordBoundary = shortened.lastIndexOf(' ');
    const safe = (wordBoundary > 70 ? shortened.slice(0, wordBoundary) : shortened).trimEnd().replace(/[.!?。！？]+$/u, '');
    return `${safe}…`;
  }

  const api = { persistBeforeCommit, normalizeAdminComments, summarizePollIntro };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SISEON_ADMIN_OPERATIONS = api;
})(typeof window !== 'undefined' ? window : globalThis);
