(function (root) {
  async function persistBeforeCommit({ persist, commit, audit }) {
    const result = await persist();
    if (result && result.error) throw result.error;
    if (typeof commit === 'function') await commit(result);
    if (typeof audit === 'function') await audit(result);
    return result;
  }

  async function persistAdminAuditAction({ persist, onSaved, onFailure }) {
    let result;
    try {
      result = await persist();
      if (result && result.error) throw result.error;
    } catch (error) {
      if (typeof onFailure === 'function') onFailure(error);
      return false;
    }
    if (typeof onSaved === 'function') onSaved(result);
    return true;
  }

  function setAuditWarning(storage, active) {
    try {
      if (active) storage.setItem('siseon-admin-audit-write-unconfirmed', '1');
      else storage.removeItem('siseon-admin-audit-write-unconfirmed');
      return true;
    } catch {
      return false;
    }
  }

  function hasAuditWarning(storage) {
    try {
      return storage.getItem('siseon-admin-audit-write-unconfirmed') === '1';
    } catch {
      return false;
    }
  }

  function setAdminBadgeCount(element, count) {
    if (!element) return;
    const value = String(count);
    element.textContent = value;
    element.setAttribute('aria-label', `${value}건`);
  }

  function countOutstandingSupport(rows) {
    return (Array.isArray(rows) ? rows : []).filter((item) => !['답변 완료', '완료'].includes(item?.status)).length;
  }

  async function loadMemberStatusCounts(client, expiryReady, now = new Date()) {
    const countStatus = (status, currentOnly = false) => {
      let query = client.from('member_profiles').select('user_id', { count: 'exact', head: true }).eq('status', status);
      if (currentOnly && expiryReady) query = query.or(`suspended_until.is.null,suspended_until.gt.${now.toISOString()}`);
      return query;
    };
    const results = await Promise.all([countStatus('active'), countStatus('warned'), countStatus('suspended', true)].map(query => Promise.resolve(query).catch(() => null)));
    const count = (result) => !result?.error && Number.isFinite(result?.count) ? result.count : null;
    const active = count(results[0]);
    const warned = count(results[1]);
    const suspended = count(results[2]);
    return { active, sanctioned: warned === null || suspended === null ? null : warned + suspended };
  }

  function formatAdminCount(count) {
    return Number.isFinite(count) ? count.toLocaleString('ko-KR') + '명' : '확인 불가';
  }

  async function loadReportedTargets(client, reports, openPosts, issuePosts) {
    const targets = new Map();
    const remember = (type, row) => targets.set(type + ':' + row.id, {
      owner: row.author_id, nickname: row.author_nickname, title: row.title, status: row.status, topicId: row.topic_id
    });
    for (const row of openPosts) remember('open_talk_post', row);
    for (const row of issuePosts) remember('issue_post', row);
    for (const [type, table] of [['open_talk_post', 'open_talk_posts'], ['issue_post', 'issue_posts']]) {
      const missing = [...new Set(reports.filter(row => row.target_type === type && row.target_id && !targets.has(type + ':' + row.target_id)).map(row => row.target_id))];
      for (let index = 0; index < missing.length; index += 100) {
        const ids = missing.slice(index, index + 100);
        const columns = 'id,author_id,author_nickname,title,status' + (type === 'issue_post' ? ',topic_id' : '');
        try {
          const result = await client.from(table).select(columns).in('id', ids);
          if (!result.error) for (const row of result.data || []) remember(type, row);
        } catch {}
      }
    }
    return targets;
  }

  function integrationRuntimeState(row) {
    return row?.enabled === true ? 'enabled' : row?.enabled === false ? 'disabled' : 'unknown';
  }

  function summarizeIntegrationStates(rows = [], providers = []) {
    const byProvider = new Map(rows.map((row) => [row.provider, row]));
    return providers.reduce((summary, provider) => {
      const row = byProvider.get(provider);
      const runtime = integrationRuntimeState(row);
      summary[runtime]++;
      if (row?.status === 'connected') summary.connected++;
      return summary;
    }, { enabled: 0, disabled: 0, unknown: 0, connected: 0, total: providers.length });
  }

  function appendUniqueById(existing = [], incoming = []) {
    const result = Array.isArray(existing) ? existing.slice() : [];
    const seen = new Set(result.map((row) => row?.id).filter(Boolean));
    for (const row of Array.isArray(incoming) ? incoming : []) {
      if (!row?.id || seen.has(row.id)) continue;
      seen.add(row.id);
      result.push(row);
    }
    return result;
  }

  function filterAndPaginateRows(rows, { query = '', fields = [], page = 1, pageSize = 25 } = {}) {
    if (!Number.isInteger(pageSize) || pageSize < 1) throw new TypeError('pageSize는 양의 정수여야 합니다.');
    const normalizedQuery = String(query ?? '').trim().toLocaleLowerCase();
    const searchableFields = Array.isArray(fields) ? fields : [];
    const filtered = (Array.isArray(rows) ? rows : []).filter((row) => !normalizedQuery || searchableFields.some((field) => String(row?.[field] ?? '').toLocaleLowerCase().includes(normalizedQuery)));
    const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
    const requestedPage = Number.isInteger(page) ? page : 1;
    const currentPage = Math.min(Math.max(1, requestedPage), pageCount);
    const start = (currentPage - 1) * pageSize;
    return { rows: filtered.slice(start, start + pageSize), total: filtered.length, page: currentPage, pageCount, pageSize };
  }

  function normalizeAdminComments(result) {
    if (result?.error) return null;
    return Array.isArray(result?.data) ? result.data : [];
  }

  async function fetchPagedRows(fetchPage, { pageSize = 100, maxRows = 1000 } = {}) {
    if (typeof fetchPage !== 'function' || !Number.isInteger(pageSize) || pageSize < 1 || !Number.isInteger(maxRows) || maxRows < 1) {
      throw new TypeError('페이지 조회 함수와 양의 정수 pageSize/maxRows가 필요합니다.');
    }
    const data = [];
    let count = null;
    while (data.length < maxRows) {
      const from = data.length;
      const to = Math.min(from + pageSize, maxRows) - 1;
      const result = await fetchPage(from, to);
      if (result?.error) return { data: null, error: result.error, count, truncated: false };
      if (count === null && Number.isFinite(result?.count)) count = result.count;
      const page = Array.isArray(result?.data) ? result.data : [];
      if (!page.length) return { data, error: null, count, truncated: false };
      data.push(...page);
      if (count !== null && data.length >= count) return { data, error: null, count, truncated: false };
    }
    if (count !== null) return { data, error: null, count, truncated: count > data.length };
    const probe = await fetchPage(data.length, data.length + pageSize - 1);
    if (probe?.error) return { data, error: null, count, truncated: true };
    return { data, error: null, count, truncated: Array.isArray(probe?.data) && probe.data.length > 0 };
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

  const api = { persistBeforeCommit, persistAdminAuditAction, setAuditWarning, hasAuditWarning, setAdminBadgeCount, countOutstandingSupport, loadMemberStatusCounts, formatAdminCount, loadReportedTargets, integrationRuntimeState, summarizeIntegrationStates, appendUniqueById, filterAndPaginateRows, normalizeAdminComments, summarizePollIntro, fetchPagedRows };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SISEON_ADMIN_OPERATIONS = api;
})(typeof window !== 'undefined' ? window : globalThis);
