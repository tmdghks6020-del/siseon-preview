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
    const value = Number.isFinite(count) ? String(count) : '—';
    element.textContent = value;
    element.setAttribute('aria-label', Number.isFinite(count) ? `${value}건` : '개수 확인 불가');
  }

  async function loadAdminQueueCounts(client) {
    const queries = {
      reports: () => client.from('user_reports').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
      inquiries: () => client.from('user_inquiries').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
      partnerships: () => client.from('partnership_inquiries').select('id', { count: 'exact', head: true }).or('status.in.(pending,reviewing),and(status.eq.answered,replied_at.is.null)'),
      suggestions: () => client.from('topic_suggestions').select('id', { count: 'exact', head: true }).eq('status', 'pending').not('qualified_at', 'is', null),
      talk: () => client.from('open_talk_posts').select('id', { count: 'exact', head: true }).eq('status', 'published')
    };
    return Object.fromEntries(await Promise.all(Object.entries(queries).map(async ([key, build]) => {
      try {
        const result = await build();
        return [key, !result.error && Number.isFinite(result.count) ? result.count : null];
      } catch { return [key, null]; }
    })));
  }

  async function loadOlderAuditSource(client, source, cursor) {
    const tables = {
      admin: ['admin_audit_log', 'id,action,target,reason,created_at'],
      content: ['content_audit', 'id,action,content_id,actor,details,created_at']
    };
    if (!tables[source] || !Number.isSafeInteger(cursor?.id) || cursor.id < 1 ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/i.test(cursor?.created_at || '') ||
        !Number.isFinite(Date.parse(cursor.created_at))) throw new Error('운영 기록 기준값을 확인할 수 없습니다.');
    const [table, columns] = tables[source];
    const date = cursor.created_at;
    const result = await client.from(table).select(columns, { count: 'exact' })
      .or(`created_at.lt.${date},and(created_at.eq.${date},id.lt.${cursor.id})`)
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1000);
    if (result.error) throw result.error;
    if (!Number.isFinite(result.count) || !Array.isArray(result.data) || (!result.data.length && result.count > 0)) {
      throw new Error('운영 기록 개수를 확인할 수 없습니다.');
    }
    return { rows: result.data, hasMore: result.count > result.data.length };
  }

  function countOutstandingSupport(rows) {
    return (Array.isArray(rows) ? rows : []).filter((item) => !['답변 완료', '완료'].includes(item?.status)).length;
  }

  function summarizeSuggestionInterests(members, interests, expiryReady, now = Date.now()) {
    if (members?.error || interests?.error || members?.truncated || interests?.truncated ||
        !Array.isArray(members?.data) || !Array.isArray(interests?.data)) return null;
    const eligible = new Set(members.data.filter(row => ['active', 'warned'].includes(row.status) ||
      (expiryReady && row.status === 'suspended' && row.suspended_until && Date.parse(row.suspended_until) <= now))
      .map(row => row.user_id));
    const counts = new Map();
    for (const row of interests.data) if (eligible.has(row.user_id)) {
      counts.set(row.suggestion_id, (counts.get(row.suggestion_id) || 0) + 1);
    }
    return counts;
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
    targets.incomplete = false;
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
          if (result.error || !Array.isArray(result.data)) targets.incomplete = true;
          else for (const row of result.data) remember(type, row);
        } catch { targets.incomplete = true; }
        if (ids.some(id => !targets.get(type + ':' + id)?.owner)) targets.incomplete = true;
      }
    }
    return targets;
  }

  async function loadAdminMemberPage(client, { query = '', status = '전체', page = 1, pageSize = 25, expiryReady = true, now = new Date() } = {}) {
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1) throw new TypeError('페이지 값이 올바르지 않습니다.');
    const columns = 'user_id,nickname,status,trust_level,created_at' + (expiryReady ? ',suspended_until' : '');
    let request = client.from('member_profiles').select(columns, { count: 'exact' })
      .order('created_at', { ascending: false }).order('user_id', { ascending: false });
    const value = String(query).trim();
    if (/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)) request = request.eq('user_id', value);
    else if (value) request = request.ilike('nickname', '%' + value.replace(/[\\%_*]/g, '\\$&') + '%');
    const statuses = { '정상': 'active', '주의': 'warned', '탈퇴': 'deleted', '7일 정지': 'suspended', '정지 기간 만료': 'suspended', '정지(기한 미설정)': 'suspended' };
    if (status !== '전체') {
      if (!statuses[status]) throw new TypeError('회원 상태를 확인해 주세요.');
      if (!expiryReady && ['7일 정지', '정지 기간 만료'].includes(status)) return { data: [], count: 0 };
      request = request.eq('status', statuses[status]);
      if (expiryReady && status === '7일 정지') request = request.gt('suspended_until', now.toISOString());
      if (expiryReady && status === '정지 기간 만료') request = request.lte('suspended_until', now.toISOString());
      if (expiryReady && status === '정지(기한 미설정)') request = request.is('suspended_until', null);
    }
    const result = await request.range((page - 1) * pageSize, page * pageSize - 1);
    if (result.error) throw result.error;
    if (!Number.isFinite(result.count)) throw new Error('회원 검색 전체 개수를 확인할 수 없습니다.');
    return { data: Array.isArray(result.data) ? result.data : [], count: result.count };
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
      if (!Array.isArray(result?.data)) {
        return { data: null, error: new Error('목록 응답을 확인할 수 없습니다. 다시 조회해 주세요.'), count, truncated: false };
      }
      if (count === null && Number.isFinite(result?.count)) count = result.count;
      const page = result.data;
      if (!page.length) {
        if (count !== null && data.length < count) {
          return { data: null, error: new Error('목록이 조회 중 변경되었거나 일부를 불러오지 못했습니다. 다시 조회해 주세요.'), count, truncated: false };
        }
        return { data, error: null, count, truncated: false };
      }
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

  function adminPostVisibilityAction(status) {
    if (status === '공개') return 'hide';
    if (status === '숨김' || status === '삭제됨') return 'restore';
    return null;
  }

  function formatAuditCsvCell(value) {
    const text=String(value ?? '');
    const safe=/^[\s\u0000-\u001f]*[=+\-@]/u.test(text) || /^[\t\r\n]/u.test(text) ? "'"+text : text;
    return '"'+safe.replace(/"/g,'""')+'"';
  }

  const api = { summarizeSuggestionInterests, formatAuditCsvCell, persistBeforeCommit, persistAdminAuditAction, setAuditWarning, hasAuditWarning, setAdminBadgeCount, loadAdminQueueCounts, loadOlderAuditSource, countOutstandingSupport, loadMemberStatusCounts, formatAdminCount, loadReportedTargets, loadAdminMemberPage, integrationRuntimeState, summarizeIntegrationStates, appendUniqueById, filterAndPaginateRows, normalizeAdminComments, summarizePollIntro, fetchPagedRows, adminPostVisibilityAction };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SISEON_ADMIN_OPERATIONS = api;
})(typeof window !== 'undefined' ? window : globalThis);
