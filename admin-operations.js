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

  const api = { persistBeforeCommit, normalizeAdminComments };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SISEON_ADMIN_OPERATIONS = api;
})(typeof window !== 'undefined' ? window : globalThis);
