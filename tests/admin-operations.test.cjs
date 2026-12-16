const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { runInNewContext } = require('node:vm');
const { persistBeforeCommit, persistAdminAuditAction, setAuditWarning, hasAuditWarning, normalizeAdminComments, summarizePollIntro, fetchPagedRows, setAdminBadgeCount, countOutstandingSupport, summarizeIntegrationStates, appendUniqueById, filterAndPaginateRows } = require('../admin-operations.js');
const { loadMemberStatusCounts, formatAdminCount, loadReportedTargets, loadAdminMemberPage } = require('../admin-operations.js');

test('audit CSV neutralizes formulas and escapes quoted text', () => {
  const { formatAuditCsvCell } = require('../admin-operations.js');
  for (const value of ['=1+1','+SUM(A1)','-1+2','@SUM(A1)','  =1','\ttext','\r=1']) {
    assert.equal(formatAuditCsvCell(value), '"'+ "'"+value+'"');
  }
  assert.equal(formatAuditCsvCell('a,"b"'), '"a,""b"""');
  assert.equal(formatAuditCsvCell(null), '""');
  assert.match(app,/map\(window\.SISEON_ADMIN_OPERATIONS\.formatAuditCsvCell\)/);
});

test('mobile admin navigation exposes expanded state and returns focus after selection', () => {
  const html = readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  assert.match(html, /id="adminMobileMenu" aria-controls="adminSidebar" aria-expanded="false"/);
  assert.match(html, /\.admin-sidebar:not\(\.is-open\)\{display:none\}/);
  assert.match(app, /adminMobileMenu\.setAttribute\('aria-expanded', String\(open\)\)/);
  assert.match(app, /setAdminMobileMenu\(false\);\s*adminMobileMenu\.focus\(\)/);
});

test('member search and status filters use server pagination beyond the loaded list', async () => {
  const calls = [];
  const request = {};
  for (const method of ['select','order','eq','ilike','gt','lte','is']) request[method] = (...args) => { calls.push([method, ...args]); return request; };
  request.range = async (...args) => { calls.push(['range', ...args]); return { data: [{ user_id: 'member' }], count: 1201 }; };
  const client = { from(table) { assert.equal(table, 'member_profiles'); return request; } };
  const result = await loadAdminMemberPage(client, { query: '시선', status: '7일 정지', page: 41, pageSize: 25, now: new Date('2026-12-15T00:00:00Z') });
  assert.equal(result.count, 1201);
  assert.ok(calls.some(call => call[0] === 'ilike' && call[1] === 'nickname' && call[2] === '%시선%'));
  assert.ok(calls.some(call => call[0] === 'gt' && call[1] === 'suspended_until'));
  assert.deepEqual(calls.at(-1), ['range', 1000, 1024]);
  calls.length = 0;
  await loadAdminMemberPage(client, { query: '12345678-1234-1234-1234-123456789abc' });
  assert.ok(calls.some(call => call[0] === 'eq' && call[1] === 'user_id'));
  assert.deepEqual(await loadAdminMemberPage(client, { status: '정지 기간 만료', expiryReady: false }), { data: [], count: 0 });
});

test('late member search responses cannot replace newer results or survive sign out', async () => {
  const ensure = app.match(/function ensureMemberPage\(query, status, page\) \{[\s\S]*?\n\}/)?.[0];
  const invalidate = app.match(/function invalidateMemberPage\(\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(ensure && invalidate);
  const scheduled = [];
  const pending = [];
  let renders = 0;
  const context = {
    memberPageState: { key: null, rows: [], total: 0, loading: false, error: '', version: 0 },
    adminOperations: { suspensionExpirySchemaReady: true, reports: [] },
    adminListViews: { members: { page: 1 } },
    adminListPageSize: 25, memberAuth: {}, isVerifiedAdmin: true, currentAdminPage: 'members',
    setTimeout(fn) { scheduled.push(fn); return scheduled.length; }, clearTimeout() {},
    mapAdminMember(row) { return { id: row.user_id }; },
    renderMembersTable() { renders++; },
    window: { SISEON_ADMIN_OPERATIONS: { loadAdminMemberPage() { return new Promise(resolve => pending.push(resolve)); } } }
  };
  const api = runInNewContext(ensure + '\n' + invalidate + '\n({ ensureMemberPage, invalidateMemberPage })', context);
  api.ensureMemberPage('old', '전체', 1);
  const oldRequest = scheduled[0]();
  api.ensureMemberPage('new', '전체', 1);
  const newRequest = scheduled[1]();
  pending[1]({ data: [{ user_id: 'new' }], count: 1 });
  await newRequest;
  pending[0]({ data: [{ user_id: 'old' }], count: 1 });
  await oldRequest;
  assert.equal(context.memberPageState.rows[0].id, 'new');
  assert.equal(renders, 1);
  api.invalidateMemberPage();
  assert.equal(context.memberPageState.rows.length, 0);
});

test('reported targets outside the loaded list are fetched by type and failures remain unknown', async () => {
  const calls = [];
  const client = {
    from(table) {
      return {
        select() { return this; },
        async in(column, ids) {
          calls.push({ table, ids });
          if (table === 'open_talk_posts') return { error: { message: 'denied' } };
          return { data: [{ id: 'old', author_id: 'member', status: 'hidden', topic_id: 'topic' }] };
        }
      };
    }
  };
  const targets = await loadReportedTargets(client, [
    { target_type: 'issue_post', target_id: 'old' },
    { target_type: 'open_talk_post', target_id: 'old' },
    { target_type: 'issue_post', target_id: 'old' }
  ], [], [{ id: 'recent', status: 'published', topic_id: 'recent-topic' }]);
  assert.equal(targets.get('issue_post:old').status, 'hidden');
  assert.equal(targets.get('issue_post:old').topicId, 'topic');
  assert.equal(targets.get('issue_post:recent').topicId, 'recent-topic');
  assert.equal(targets.has('open_talk_post:old'), false);
  assert.equal(calls.length, 2);
});

test('member summary counts use exact server totals and exclude expired suspensions', async () => {
  const filters = [];
  const client = {
    from(table) {
      assert.equal(table, 'member_profiles');
      const filter = {};
      const query = {
        select(columns, options) { assert.deepEqual(options, { count: 'exact', head: true }); return this; },
        eq(column, value) { filter[column] = value; return this; },
        or(value) { filter.or = value; return this; },
        then(resolve) {
          filters.push(filter);
          resolve({ count: { active: 1200, warned: 4, suspended: 3 }[filter.status], error: null });
        }
      };
      return query;
    }
  };
  const counts = await loadMemberStatusCounts(client, true, new Date('2026-12-15T00:00:00Z'));
  assert.deepEqual(counts, { active: 1200, sanctioned: 7 });
  assert.equal(filters.find(item => item.status === 'suspended').or, 'suspended_until.is.null,suspended_until.gt.2026-12-15T00:00:00.000Z');
  assert.equal(formatAdminCount(null), '확인 불가');
  assert.equal(formatAdminCount(1200), '1,200명');
});

test('member summary shows unavailable counts after a query failure', async () => {
  const client = {
    from() {
      let status;
      return {
        select() { return this; },
        eq(column, value) { status = value; return this; },
        or() { throw new Error('Legacy schema must not filter expiry'); },
        then(resolve) { resolve(status === 'warned' ? { error: { message: 'denied' } } : { count: 0 }); }
      };
    }
  };
  assert.deepEqual(await loadMemberStatusCounts(client, false), { active: 0, sanctioned: null });
});
const adminOperationsSource = readFileSync(path.resolve(__dirname, '..', 'admin-operations.js'), 'utf8');
const app = readFileSync(path.resolve(__dirname, '..', 'app.js'), 'utf8');
const indexHtml = readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const contentAdmin = readFileSync(path.resolve(__dirname, '..', 'supabase/functions/content-admin/index.ts'), 'utf8');
const contentAuditMigrationPath = path.resolve(__dirname, '..', 'supabase/migrations/202612110002_content_audit.sql');
const contentAuditMigration = require('node:fs').existsSync(contentAuditMigrationPath) ? readFileSync(contentAuditMigrationPath, 'utf8') : '';
const reportModerationMigrationPath = path.resolve(__dirname, '..', 'supabase/migrations/20261212020102_admin_moderate_post.sql');
const reportModerationMigration = require('node:fs').existsSync(reportModerationMigrationPath) ? readFileSync(reportModerationMigrationPath, 'utf8') : '';
const suspensionExpiryMigrationPath = path.resolve(__dirname, '..', 'supabase/migrations/20261212020625_member_suspension_expiry.sql');
const suspensionExpiryMigration = require('node:fs').existsSync(suspensionExpiryMigrationPath) ? readFileSync(suspensionExpiryMigrationPath, 'utf8') : '';
const memberModerationMigrationPath = path.resolve(__dirname, '..', 'supabase/migrations/20261212020637_admin_moderate_member.sql');
const memberModerationMigration = require('node:fs').existsSync(memberModerationMigrationPath) ? readFileSync(memberModerationMigrationPath, 'utf8') : '';
const partnershipReplyMigrationPath = path.resolve(__dirname, '..', 'supabase/migrations/20261212090019_20261212084624_partnership_member_replies.sql');
const partnershipReplyMigration = require('node:fs').existsSync(partnershipReplyMigrationPath) ? readFileSync(partnershipReplyMigrationPath, 'utf8') : '';
const reversibleTopicMigrationPath = path.resolve(__dirname, '..', 'supabase/migrations/20261212051034_reversible_topic_moderation.sql');
const reversibleTopicMigration = require('node:fs').existsSync(reversibleTopicMigrationPath) ? readFileSync(reversibleTopicMigrationPath, 'utf8') : '';

test('dashboard explains that anonymous browser visit totals are estimates', () => {
  assert.match(app, /오늘 방문자[\s\S]*?익명 브라우저 식별자 기반 추정치입니다[\s\S]*?자동화 호출로 실제 사람 수와 다를 수 있습니다/);
  assert.match(app, /memberAuth\.rpc\('record_site_visit'/);
});

test('member inquiry history displays the available reply when either request rejects', async () => {
  const start = app.indexOf('async function loadMyInquiries(');
  const end = app.indexOf('function openInquiryReply(', start);
  const render = app.slice(start, end);
  const routes = {
    get_my_siseon_inquiries: '#memberInquiries',
    get_my_siseon_partnership_inquiries: '#memberPartnershipInquiries'
  };
  for (const [failedRpc, failedSelector] of Object.entries(routes)) {
    const targets = Object.fromEntries(Object.values(routes).map(selector => [selector, { isConnected: true }]));
    await runInNewContext(render + '\nloadMyInquiries("member", 1);', {
      document: { querySelector: selector => targets[selector] },
      memberPageLoad: 1,
      memberSession: { user: { id: 'member' } },
      escapeSiteText: String,
      memberAuth: { rpc: async name => {
        if (name === failedRpc) throw new Error('Network failure');
        return { data: [{ title: '문의', message: '본문', reply: '답변 예시', created_at: '2026-12-14', replied_at: '2026-12-14' }] };
      } }
    });
    const available = Object.values(routes).find(selector => selector !== failedSelector);
    assert.match(targets[failedSelector].textContent, /불러오지 못했습니다/);
    assert.match(targets[available].innerHTML, /답변 예시/);
  }
});

test('admin operations notice describes current save and AI review behavior', () => {
  const notice = indexHtml.slice(indexHtml.indexOf('class="admin-demo-notice"'), indexHtml.indexOf('</details>', indexHtml.indexOf('class="admin-demo-notice"')));
  assert.match(notice, /저장 완료 표시와 운영 기록을 확인/);
  assert.match(notice, /AI 초안은 운영자가 검토·승인한 뒤 공개/);
  assert.match(notice, /실제 공급자 요청과 사용량이 발생할 수/);
  assert.doesNotMatch(notice, /신고 조치처럼 여러 번 저장하는 절차는 부분 실패/);
});

test('failed server save leaves local state and audit untouched', async () => {
  const calls = [];
  await assert.rejects(persistBeforeCommit({
    persist: async () => { calls.push('persist'); throw new Error('RLS rejected'); },
    commit: () => calls.push('commit'),
    audit: () => calls.push('audit')
  }), /RLS rejected/);
  assert.deepEqual(calls, ['persist']);
});

test('successful server save commits local state then audit', async () => {
  const calls = [];
  await persistBeforeCommit({
    persist: async () => { calls.push('persist'); return { id: 'row-1' }; },
    commit: (row) => calls.push(`commit:${row.id}`),
    audit: (row) => calls.push(`audit:${row.id}`)
  });
  assert.deepEqual(calls, ['persist', 'commit:row-1', 'audit:row-1']);
});

test('Supabase error result blocks local state and audit', async () => {
  const calls = [];
  await assert.rejects(persistBeforeCommit({
    persist: async () => ({ error: new Error('policy denied') }),
    commit: () => calls.push('commit'),
    audit: () => calls.push('audit')
  }), /policy denied/);
  assert.deepEqual(calls, []);
});

test('failed audit insert reports an unconfirmed record and never marks it saved locally', async () => {
  const events = [];
  const failure = new Error('permission denied');
  const saved = await persistAdminAuditAction({
    persist: async () => ({ error: failure }),
    onSaved: () => events.push('saved'),
    onFailure: (error) => events.push(`failure:${error.message}`)
  });
  assert.equal(saved, false);
  assert.deepEqual(events, ['failure:permission denied']);
});

test('successful audit insert marks the record saved only after persistence resolves', async () => {
  const events = [];
  const saved = await persistAdminAuditAction({
    persist: async () => { events.push('persist'); return { error: null }; },
    onSaved: () => events.push('saved'),
    onFailure: () => events.push('failure')
  });
  assert.equal(saved, true);
  assert.deepEqual(events, ['persist', 'saved']);
});

test('audit write warning survives page reload until an administrator acknowledges it', () => {
  const values = new Map();
  const sessionStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key)
  };
  setAuditWarning(sessionStorage, true);
  assert.equal(hasAuditWarning(sessionStorage), true);
  setAuditWarning(sessionStorage, false);
  assert.equal(hasAuditWarning(sessionStorage), false);
});

test('admin count badges update their accessible label with the rendered count', () => {
  const attributes = new Map([['aria-label', '불러오는 중']]);
  const badge = { textContent: '—', setAttribute: (name, value) => attributes.set(name, value) };
  setAdminBadgeCount(badge, 12);
  assert.equal(badge.textContent, '12');
  assert.equal(attributes.get('aria-label'), '12건');
  assert.doesNotThrow(() => setAdminBadgeCount(null, 0));
  setAdminBadgeCount(badge, null);
  assert.equal(badge.textContent, '—');
  assert.equal(attributes.get('aria-label'), '개수 확인 불가');
  assert.match(app, /function updateAdminQueueBadges\(\)/);
});

test('answered support requests are excluded from pending badges and dashboard counts', () => {
  const render = app.slice(app.indexOf('function renderAdminPage('));
  assert.match(render, /updateAdminQueueBadges\(\)/);
  assert.match(render, /const unanswered = adminQueueCounts\.inquiries/);
  assert.match(render, /const openPartners = adminQueueCounts\.partnerships/);
  assert.equal(countOutstandingSupport([{ status: '답변 완료' }, { status: '완료' }, { status: '미답변' }, { status: '답변 상태 확인' }]), 2);
  assert.equal(countOutstandingSupport([]), 0);
  assert.match(adminOperationsSource, /function countOutstandingSupport\(rows\)/);
  assert.match(indexHtml, /app\.js\?v=promo-layout-20261215/);
  assert.match(indexHtml, /admin-operations\.js\?v=audit-csv-20261215/);
});

test('archive pages use a stable bounded server cursor and retain unique rows', () => {
  const topicsRoute = contentAdmin.slice(contentAdmin.indexOf("if (action === 'topics-public')"), contentAdmin.indexOf("if (action === 'topic-scheduler-tick')"));
  const pageLoader = app.slice(app.indexOf('async function loadMoreArchivedTopics()'), app.indexOf('function createPublicTopicsState('));
  const renderer = app.slice(app.indexOf('function renderEditorialArchives()'), app.indexOf('async function managePollFromAdmin('));
  assert.match(topicsRoute, /archive_page === true/);
  assert.match(topicsRoute, /\.order\('archived_at', \{ ascending: false \}\)\.order\('id', \{ ascending: false \}\)/);
  assert.equal([...topicsRoute.matchAll(/\.eq\('status', 'archived'\)\.order\('archived_at', \{ ascending: false \}\)\.order\('id', \{ ascending: false \}\)/g)].length, 2);
  assert.match(topicsRoute, /archivePageSize \+ 1/);
  assert.match(topicsRoute, /archived_at\.lt\.\$\{cursorArchivedAt\},and\(archived_at\.eq\.\$\{cursorArchivedAt\},id\.lt\.\$\{cursorId\}\)/);
  assert.match(pageLoader, /archive_cursor: \{ archived_at: last\.archiveCursorAt, id: last\.topicUuid \}/);
  assert.match(pageLoader, /appendUniqueById\(publishedArchiveTopics, next\)/);
  assert.match(renderer, /publishedArchiveTopics\.slice\(0, 4\)/);
  assert.match(renderer, /loadMoreArchive/);
  assert.match(renderer, /다음 보관 투표를 불러오지 못했습니다/);
  assert.deepEqual(appendUniqueById([{ id: 'topic-a', title: '기존' }], [{ id: 'topic-a', title: '중복' }, { id: 'topic-b', title: '새 항목' }]), [
    { id: 'topic-a', title: '기존' }, { id: 'topic-b', title: '새 항목' }
  ]);
});

test('admin list pagination searches selected fields and clamps stale pages', () => {
  const rows = [
    { title: '첫 번째', message: '문의 내용 A' },
    { title: '두 번째', message: '문의 내용 B' },
    { title: '세 번째', message: '다른 내용' }
  ];
  assert.deepEqual(filterAndPaginateRows(rows, { query: '문의', fields: ['title', 'message'], page: 2, pageSize: 1 }), {
    rows: [{ title: '두 번째', message: '문의 내용 B' }], total: 2, page: 2, pageCount: 2, pageSize: 1
  });
  assert.equal(filterAndPaginateRows(rows, { query: '없는 검색어', fields: ['title'], page: 99 }).page, 1);
  assert.throws(() => filterAndPaginateRows(rows, { pageSize: 0 }), /양의 정수/);
});

test('member, report, and contact queues expose search and page navigation', () => {
  assert.match(app, /memberPagination/);
  assert.match(app, /data-admin-list-search="members"/);
  assert.match(app, /adminListSearchMarkup\('reports'/);
  assert.match(app, /data-admin-list-search="\$\{page\}"/);
  assert.match(app, /data-admin-list-page/);
  assert.match(app, /state\.status = event\.target\.value; state\.page = 1; renderAdminPage\(currentAdminPage\)/);
  assert.match(app, /isInquiry \? \['전체', '미답변', '답변 완료', '완료'\]/);
  assert.match(app, /item\.answeredAt \? '답변 완료' : '미답변'/);
});

test('support queues expose older server pages with a stable created-at and ID cursor', () => {
  const refresh = app.slice(app.indexOf('async function refreshAdminOperations()'), app.indexOf('function saveEditorialState()'));
  const loader = app.slice(app.indexOf('async function loadOlderSupportRecords(key)'), app.indexOf('function rerenderAdminList(key)'));
  assert.match(refresh, /user_inquiries'\)\.select\('id,category,title,sender,user_id,message,status,admin_note,created_at,answered_at',\{count:'exact'\}\)\.order\('created_at',\{ascending:false\}\)\.order\('id',\{ascending:false\}\)/);
  assert.match(refresh, /partnership_inquiries'\)\.select\('id,category,title,organization,user_id,message,status,admin_note,admin_reply,replied_at,created_at',\{count:'exact'\}\)\.order\('created_at',\{ascending:false\}\)\.order\('id',\{ascending:false\}\)/);
  assert.match(loader, /created_at\.lt\.\$\{cursorDate\},and\(created_at\.eq\.\$\{cursorDate\},id\.lt\.\$\{cursorRow\.id\}\)/);
  assert.match(loader, /const cursorDate = cursorRow\.createdAt/);
  assert.doesNotMatch(loader, /new Date\(cursorRow\.createdAt\)\.toISOString\(\)/);
  assert.match(loader, /\.limit\(1000\)/);
  assert.match(loader, /select\(columns, \{ count: 'exact' \}\)/);
  assert.match(loader, /Number\.isFinite\(count\) \? count > rows\.length : rows\.length > 0/);
  assert.match(loader, /appendUniqueById\(current, batch\)/);
  assert.match(app, /data-admin-load-older/);
  assert.match(app, /const totalSupportRows = Number\.isFinite\(inboxState\.totalRows\) \? inboxState\.totalRows : items\.length/);
});

test('announcements, suggestions, discussions, and audit lists paginate without discarding an announcement draft', () => {
  for (const page of ['announcements', 'topic-suggestions', 'discussion-management', 'open-talk', 'audit']) {
    assert.match(app, new RegExp(`adminListSearchMarkup\\('${page}'`));
  }
  assert.match(app, /key === 'announcements' \? document\.querySelector\('#announcementEditor'\)/);
  assert.match(app, /savedFormState/);
});

test('AI integration summary separates runtime enablement from connection test status', () => {
  const summary = summarizeIntegrationStates([
    { provider: 'openrouter', enabled: true, status: 'error' },
    { provider: 'groq', enabled: true, status: 'connected' },
    { provider: 'openai', enabled: false, status: 'connected' }
  ], ['openrouter', 'groq', 'openai', 'gemini']);
  assert.deepEqual(summary, { enabled: 2, disabled: 1, unknown: 1, connected: 2, total: 4 });
  const renderer = readFileSync(path.resolve(__dirname, '..', 'content-automation.js'), 'utf8');
  assert.match(renderer, /summarizeIntegrationStates/);
  assert.match(renderer, /integrationRuntimeState\(row\)/);
  assert.match(renderer, /연결 테스트/);
});

test('promotion content is paged per issue and photo search waits for an explicit click', () => {
  const renderer = readFileSync(path.resolve(__dirname, '..', 'content-automation.js'), 'utf8');
  const handler = readFileSync(path.resolve(__dirname, '..', 'supabase/functions/content-admin/index.ts'), 'utf8');
  const listAction = handler.slice(handler.indexOf("if (action === 'list')"), handler.indexOf("if (action === 'save')", handler.indexOf("if (action === 'list')")));
  const loadContents = renderer.match(/async function loadContents\(\) \{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(listAction, /\.select\('\*', \{ count: 'exact' \}\)/);
  assert.match(listAction, /\.in\('issue_id', \[issueId, 'topic-' \+ issueId\]\)/);
  assert.match(listAction, /\.neq\('status', 'rejected'\)/);
  assert.match(listAction, /\.range\(start, start \+ pageSize\)/);
  assert.match(listAction, /pageInfo: \{ page, pageSize, total: count \?\? null, hasMore/);
  assert.match(listAction, /for \(const job of jobs\) if \(!jobMap\.has\(job\.content_id\)\)/);
  assert.match(loadContents, /call\('list', \{ .*issueId.*page: contentPage/s);
  assert.doesNotMatch(loadContents, /\.click\(\)/);
  assert.match(renderer, /data-content-page="next"/);
  assert.match(renderer, /data-content-page="previous"/);
  assert.match(renderer, /aria-label="홍보 콘텐츠 페이지"/);
});

test('admin audit failures are surfaced and every completed admin action awaits its log result', () => {
  const logger = app.match(/async function logAdminAction\([\s\S]*?\n\}/)?.[0] || '';
  assert.match(logger, /persistAdminAuditAction/);
  assert.match(logger, /onFailure:[\s\S]*?showUserActionToast/);
  assert.match(logger, /onSaved:[\s\S]*?adminOperations\.audit\.unshift/);
  const calls = app.split(/\r?\n/).filter((line) => /logAdminAction\(/.test(line) && !/function logAdminAction/.test(line));
  assert.ok(calls.length >= 5);
  assert.ok(calls.every((line) => /await logAdminAction\(/.test(line)));
  assert.match(app, /hasAuditWarning\(window\.sessionStorage\)/);
  assert.match(app, /setAuditWarning\(window\.sessionStorage, true\)/);
  assert.match(app, /id="acknowledgeAuditWriteError"/);
  assert.match(app, /setAuditWarning\(window\.sessionStorage, false\)/);
});

test('announcement writes use the atomic audited RPC and reject stale versions', () => {
  const actions = app.slice(app.indexOf("const announcementAction = event.target.closest('[data-announcement-action]')"), app.indexOf("const pageButton = event.target.closest('[data-admin-page]')"));
  const submitStart = app.indexOf("if (event.target.id !== 'announcementEditor')");
  const submit = app.slice(submitStart, app.indexOf("document.querySelector('#reviewQueueList').addEventListener('click'", submitStart));
  const migration = readFileSync(path.resolve(__dirname, '../supabase/migrations/20261212055336_admin_manage_announcement.sql'), 'utf8');
  const permissionMigration = readFileSync(path.resolve(__dirname, '../supabase/migrations/20261212061920_lock_announcement_writes_to_rpc.sql'), 'utf8');
  assert.match(actions, /rpc\('admin_manage_announcement'/);
  assert.match(actions, /p_expected_updated_at: item\.updatedAt/);
  assert.match(actions, /if \(error\) throw error;[\s\S]*?if \(!data\?\.id \|\| !data\?\.updated_at\)/);
  assert.match(actions, /error\?\.code==='40001'[\s\S]*?새로고침 후 다시 시도해 주세요/);
  assert.match(submit, /p_action: existing \? 'update' : 'create'/);
  assert.match(submit, /await memberAuth\.rpc\('admin_manage_announcement'/);
  assert.match(submit, /error\?\.code==='40001'[\s\S]*?새로고침 후 다시 시도해 주세요/);
  assert.doesNotMatch(submit, /await logAdminAction/);
  assert.match(migration, /insert into public\.admin_audit_log[\s\S]*?return jsonb_build_object/i);
  assert.match(migration, /updated_at = p_expected_updated_at/);
  assert.match(migration, /updated_at = greatest\(clock_timestamp\(\), updated_at \+ interval '1 microsecond'\)/);
  assert.match(migration, /grant execute on function public\.admin_manage_announcement[\s\S]*to authenticated/i);
  assert.match(permissionMigration, /revoke insert, update, delete on public\.announcements from public, anon, authenticated/i);
  assert.match(permissionMigration, /after the website has deployed/i);
  assert.match(app, /created_at,updated_at/);
  assert.match(app, /updatedAt: row\.updated_at/);
});

test('admin comment query errors remain distinguishable from a legitimately empty comment list', () => {
  assert.equal(normalizeAdminComments({ data: null, error: new Error('RLS rejected') }), null);
  assert.deepEqual(normalizeAdminComments({ data: [], error: null }), []);
  assert.deepEqual(normalizeAdminComments({ data: [{ id: 'comment-1' }], error: null }), [{ id: 'comment-1' }]);
  assert.match(app, /if\(loadedTalkComments===null \|\| talkCommentsResult\.truncated\) adminOperations\.openTalkPosts\.forEach\(post=>\{post\.comments=null;\}\)/);
  assert.match(app, /const commentsAvailable = Array\.isArray\(item\.comments\)/);
  assert.match(app, /댓글 수 확인 전/);
  assert.match(app, /async function loadAdminTalkComments\(id\)/);
  assert.match(app, /data-admin-talk-comments/);
});

test('admin list queries continue across Supabase response page limits and retain exact totals', async () => {
  const rows = Array.from({ length: 137 }, (_, index) => ({ id: index + 1 }));
  const ranges = [];
  const result = await fetchPagedRows(async (from, to) => {
    ranges.push([from, to]);
    return { data: rows.slice(from, to + 1), error: null, count: rows.length };
  }, { pageSize: 100, maxRows: 1000 });
  assert.equal(result.error, null);
  assert.equal(result.data.length, 137);
  assert.equal(result.count, 137);
  assert.deepEqual(ranges, [[0, 99], [100, 199]]);
});

test('admin list query page failures do not return a misleading partial result', async () => {
  let calls = 0;
  const result = await fetchPagedRows(async () => {
    calls++;
    return calls === 1
      ? { data: Array.from({ length: 100 }, (_, index) => ({ id: index })), error: null, count: 137 }
      : { data: null, error: new Error('page unavailable'), count: null };
  }, { pageSize: 100, maxRows: 1000 });
  assert.match(result.error.message, /page unavailable/);
  assert.equal(result.data, null);
});

test('admin list query reports when the safety row cap hides older entries', async () => {
  const result = await fetchPagedRows(async (from, to) => ({
    data: Array.from({ length: Math.min(to - from + 1, 100) }, (_, index) => ({ id: from + index })),
    error: null,
    count: 137
  }), { pageSize: 100, maxRows: 100 });
  assert.equal(result.data.length, 100);
  assert.equal(result.count, 137);
  assert.equal(result.truncated, true);
});

test('admin operational tables use the shared paged reader', () => {
  const refresh = app.match(/async function refreshAdminOperations\(\) \{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(refresh, /fetchPagedRows/);
  assert.match(refresh, /open_talk_posts/);
  assert.match(refresh, /user_reports/);
  assert.match(refresh, /issue_posts/);
  assert.match(refresh, /paged\(\(\)=>memberAuth\.from\('admin_audit_log'\)/);
  assert.match(refresh, /paged\(\(\)=>memberAuth\.from\('content_audit'\)/);
  assert.match(refresh, /adminOperations\.openTalkPosts=talk\.map/);
});

test('admin safety and contact queues select only fields used by the interface', () => {
  const refresh = app.slice(app.indexOf('async function refreshAdminOperations()'), app.indexOf('const adminActionDialog ='));
  assert.match(refresh, /from\('user_reports'\)\.select\('id,target_type,target_id,reason,details,status,created_at',\{count:'exact'\}\)/);
  assert.match(refresh, /from\('user_inquiries'\)\.select\('id,category,title,sender,user_id,message,status,admin_note,created_at,answered_at',\{count:'exact'\}\)/);
  assert.match(refresh, /from\('partnership_inquiries'\)\.select\('id,category,title,organization,user_id,message,status,admin_note,admin_reply,replied_at,created_at',\{count:'exact'\}\)/);
  for (const table of ['user_reports', 'user_inquiries', 'partnership_inquiries']) {
    assert.doesNotMatch(refresh, new RegExp(`from\\('${table}'\\)\\.select\\('\\*'\\)`));
  }
});

test('member expiry is optional in admin reads until the reviewed schema migration is applied', () => {
  assert.match(app, /memberQuery\.select\('user_id,nickname,status,suspended_until,trust_level,created_at'/);
  assert.match(app, /function isMissingSuspensionExpiryColumn\(error\)[\s\S]*?\['42703','PGRST204'\][\s\S]*?description\.includes\('suspended_until'\)/);
  assert.match(app, /memberQuery\.select\('user_id,nickname,status,trust_level,created_at'/);
  assert.match(app, /suspensionExpirySchemaReady=false/);
  assert.match(app, /7일 정지 기간 설정 기능은 데이터베이스 적용 후 사용할 수 있습니다/);
  assert.match(app, /if\(action==='suspend-member'&&adminOperations\.suspensionExpirySchemaReady===false\)/);
});

test('poll summary keeps decimal percentages intact and ends with a visible ellipsis when shortened', () => {
  const source = '두경부암 환자를 대상으로 한 임상시험에서 병용 요법이 29.3%의 병리학적 반응을 보였다. 전문가들은 표준 치료를 대체하려면 더 많은 근거가 필요하다고 설명했다.';
  assert.equal(summarizePollIntro(source), '두경부암 환자를 대상으로 한 임상시험에서 병용 요법이 29.3%의 병리학적 반응을 보였다.');
  const longSource = `이 수치는 29.3%이며 ${'충분한 설명을 덧붙여 문장 길이를 늘립니다 '.repeat(12)}끝까지 확인해야 합니다.`;
  const shortened = summarizePollIntro(longSource);
  assert.ok(shortened.endsWith('…'));
  assert.ok(!/\d\.$/.test(shortened));
});

test('home poll cards call the shared poll-summary helper instead of the operations data object', () => {  assert.match(app, /window\.SISEON_ADMIN_OPERATIONS\.summarizePollIntro\(issue\.intro\)/);  assert.doesNotMatch(app, /adminOperations\.summarizePollIntro\(issue\.intro\)/);});test('admin script changes use fresh browser cache keys', () => {
  assert.match(indexHtml, /content-automation\.js\?v=ai-fixed-model-fields-20261216/);
  assert.match(indexHtml, /admin-operations\.js\?v=audit-csv-20261215/);
  assert.match(indexHtml, /app\.js\?v=promo-layout-20261215/);
});

test('admin inbox and proposal writes request a saved row before local commit', () => {
  assert.match(app, /persistBeforeCommit\([\s\S]{0,300}?memberAuth\.from\(table\)\.update\([\s\S]{0,180}?\.select\('id'\)\.single\(\)/);
  assert.match(app, /topic_suggestions'\)\.update\(\{status:'approved'\}\)[\s\S]{0,120}?\.select\('id'\)\.single\(\)/);
  assert.match(app, /topic_suggestions'\)\.update\(\{status:'rejected',review_note:[\s\S]{0,150}?\.select\('id'\)\.single\(\)/);
});

test('admin inbox never substitutes a made-up demo message when the saved body is missing', () => {
  assert.match(app, /escapeAdminHtml\(item\.message\s*\|\|\s*'상세 내용이 저장되지 않은 문의입니다\. 추가 확인이 필요합니다\.'\)/);
  assert.doesNotMatch(app, /기존 시연 문의의 상세 본문입니다\./);
});

test('member inquiry replies are described as saved in My Page and not sent by email', () => {
  const dialog = indexHtml.match(/<dialog id="inquiryReplyDialog"[\s\S]*?<\/dialog>/)?.[0] || '';
  const handler = app.match(/function openInquiryReply\(item\) \{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(dialog, /회원 문의 답변 저장/);
  assert.match(dialog, /마이페이지 문의 내역에 저장됩니다\. 이메일은 발송되지 않습니다\./);
  assert.match(dialog, /답변 저장/);
  assert.doesNotMatch(dialog, /답변 전송/);
  assert.match(handler, /\.update\(\{status:'answered', admin_note:reply, answered_at:answeredAt\}\)/);
  assert.match(handler, /마이페이지 문의 내역에 답변을 저장했습니다\. 이메일은 발송되지 않았습니다\./);
  assert.match(handler, /답변 저장 실패/);
  assert.doesNotMatch(handler, /답변 전송/);
});

test('partnership inquiries require a member account and expose replies only through the member page', () => {
  const contactOpen = app.slice(app.indexOf("document.querySelector('footer').addEventListener('click'"), app.indexOf("document.querySelector('#contactForm').addEventListener('submit'"));
  const contactSubmit = app.slice(app.indexOf("document.querySelector('#contactForm').addEventListener('submit'"), app.indexOf("document.querySelectorAll('[data-close-dialog]')"));
  assert.match(contactOpen, /if\s*\(!isMemberSignedIn\(\)\)\s*\{\s*openLogin\(\(\)\s*=>\s*contactButton\.click\(\)\)/);
  assert.match(contactSubmit, /if\s*\(!isMemberSignedIn\(\)\)\s*\{\s*showUserActionToast\('로그인 후 문의를 접수해 주세요\.'/);
  assert.match(contactSubmit, /partnership_inquiries/);
  assert.match(app, /rpc\('get_my_siseon_partnership_inquiries'\)/);
  assert.match(app, /rpc\('admin_reply_partnership_inquiry',\s*\{p_inquiry_id:item\.id,p_reply:reply\}\)/);
  assert.match(app, /memberPartnershipInquiries/);
  assert.match(app, /data-admin-action="reply-partnerships"[^>]*\$\{item\.memberId && item\.status !== '완료' \? '' : 'disabled/);
  assert.match(app, /member-caption">기존 비회원 접수라 마이페이지 회신을 전달할 회원 계정이 없습니다\./);
});

test('partnership reply migration is owner-scoped and saves admin reply with audit atomically', () => {
  assert.match(partnershipReplyMigration, /add column if not exists admin_reply text not null default ''/i);
  assert.match(partnershipReplyMigration, /add column if not exists replied_at timestamptz/i);
  assert.match(partnershipReplyMigration, /create or replace function private\.guard_public_form\(\)/i);
  assert.match(partnershipReplyMigration, /coalesce\(payload->>'admin_reply',''\) <> '' or payload->>'replied_at' is not null/i);
  assert.match(partnershipReplyMigration, /max_submissions integer := case when actor is null then 60 else 12 end/i);
  assert.match(partnershipReplyMigration, /where \(select auth\.uid\(\)\) is not null\s+and i\.user_id = \(select auth\.uid\(\)\)/i);
  assert.match(partnershipReplyMigration, /if auth\.uid\(\) is null or not public\.is_siseon_admin\(\)/i);
  assert.match(partnershipReplyMigration, /for update/i);
  assert.match(partnershipReplyMigration, /insert into public\.admin_audit_log/i);
  assert.match(partnershipReplyMigration, /revoke all on function public\.get_my_siseon_partnership_inquiries\(\) from public, anon/i);
  assert.match(partnershipReplyMigration, /grant execute on function public\.get_my_siseon_partnership_inquiries\(\) to authenticated/i);
  assert.match(partnershipReplyMigration, /revoke all on function public\.admin_reply_partnership_inquiry\(uuid, text\) from public, anon/i);
  assert.match(partnershipReplyMigration, /grant execute on function public\.admin_reply_partnership_inquiry\(uuid, text\) to authenticated/i);
});

test('discussion management awaits Supabase before changing local status', () => {
  const issueAction = app.match(/const discussionAction = event\.target\.closest\('\[data-discussion-action\]'\)[\s\S]*?\n  \}/)?.[0] || '';
  const talkAction = app.match(/const talkAction = event\.target\.closest\('\[data-open-talk-action\]'\)[\s\S]*?\n  \}/)?.[0] || '';
  assert.match(issueAction, /await persistAdminModeration/);
  assert.match(talkAction, /await persistAdminModeration/);
  assert.ok(issueAction.indexOf('await persistAdminModeration') < issueAction.indexOf('post.status='), 'issue post state commits after the atomic RPC');
  assert.ok(talkAction.indexOf('await persistAdminModeration') < talkAction.indexOf('post.status ='), 'open talk state commits after the atomic RPC');
  assert.match(issueAction, /미처리 신고를 검토/);
  assert.match(talkAction, /미처리 신고를 검토/);
  assert.doesNotMatch(issueAction, /memberAuth\.from\('issue_posts'\)\.update/);
  assert.doesNotMatch(talkAction, /memberAuth\.from\('open_talk_posts'\)\.update/);
});

test('member moderation and role changes verify a returned row', () => {
  assert.match(app, /memberQuery\.select\('user_id,nickname,status,suspended_until,trust_level,created_at',\{count:'exact'\}\)/);
  assert.match(app, /memberTotalCount=queries\[0\]\.count \?\? members\.length/);
  assert.match(app, /const memberStatuses = \['전체', '정상', '주의', '7일 정지', '정지 기간 만료', '정지\(기한 미설정\)', '탈퇴'\]/);
  assert.match(app, /adminListViews\.members\.status === status \? 'selected'/);
  assert.match(app, /await refreshMemberStatusCounts\(suspensionExpirySchemaReady\)/);
  assert.match(app, /await refreshMemberStatusCounts\(adminOperations\.suspensionExpirySchemaReady\)/);
  assert.match(app, /formatAdminCount\(memberStatusCounts\.sanctioned\)/);
});

test('member moderation and role changes use the atomic moderation RPC before local commit', () => {
  const memberActions=app.slice(app.indexOf('async function handleAdminAction(action, id)'),app.indexOf("const adminMobileMenu ="));
  const memberSanctions=memberActions.slice(0,memberActions.indexOf("} else if (['hide-post'"));
  const roleAction=app.match(/if \(event\.target\.matches\('\[data-member-role\]'\)\) \{[\s\S]*?(?=\n  if \(event\.target\.id === 'inboxStatusFilter')/)?.[0]||'';
  assert.equal((memberSanctions.match(/persistAdminMemberModeration\(/g)||[]).length,2);
  assert.match(memberSanctions,/commitAdminMemberModeration\(result\)/);
  assert.match(memberSanctions,/showUserActionToast\(error\.message\)/);
  assert.match(roleAction,/persistAdminMemberModeration\(/);
  assert.ok(roleAction.indexOf('persistAdminMemberModeration')<roleAction.indexOf('commitAdminMemberModeration(result)'));
  assert.match(roleAction,/showUserActionToast\(error\.message\)/);
});

test('member moderation and trust changes persist atomically with a required reason', () => {
  const helper=app.match(/async function persistAdminMemberModeration\([\s\S]*?\n\}/)?.[0]||'';
  const memberActions=app.slice(app.indexOf('async function handleAdminAction(action, id)'),app.indexOf("const adminMobileMenu ="));
  const roleAction=app.match(/if \(event\.target\.matches\('\[data-member-role\]'\)\) \{[\s\S]*?(?=\n  if \(event\.target\.id === 'inboxStatusFilter')/)?.[0]||'';
  assert.match(helper,/memberAuth\.rpc\('admin_moderate_member'/);
  assert.match(helper,/audit_entry/);
  assert.match(helper,/audit\?\.action!==expectedAuditAction/);
  assert.match(helper,/audit\.reason!==reason\.trim\(\)/);
  assert.match(memberModerationMigration,/security invoker/i);
  assert.match(memberModerationMigration,/p_action not in \('warn-member','suspend-member','restore-member','change-role'\)/);
  assert.match(memberModerationMigration,/insert into public\.admin_audit_log/i);
  assert.match(memberModerationMigration,/grant execute on function public\.admin_moderate_member\(uuid,text,text,text\) to authenticated/i);
  assert.equal((memberActions.match(/persistAdminMemberModeration\(/g)||[]).length,2);
  assert.match(memberActions,/7일 이용 정지.*사유를 기록해 주세요/);
  assert.match(memberActions,/현재 이용 정지가 즉시 해제되고 경고 상태로 변경됩니다/);
  assert.match(memberActions,/기존 종료 시각을 갱신해 지금부터 7일 뒤에 해제됩니다/);
  assert.match(memberActions,/회원 정지 해제 사유/);
  assert.match(roleAction,/persistAdminMemberModeration\(/);
  assert.match(roleAction,/변경하는 사유를 남겨 주세요/);
  assert.doesNotMatch(memberActions,/\.from\('member_profiles'\)\.update/);
  assert.doesNotMatch(roleAction,/\.from\('member_profiles'\)\.update/);
});

test('editorial queue history is not shadow-saved as operational state', () => {
  const save = app.match(/function saveEditorialState\(\) \{[\s\S]*?\n\}/)?.[0] || '';
  assert.ok(save, 'editorial state save function exists');
  assert.match(save, /localStorage\.setItem\(editorialStorageKey,\s*JSON\.stringify\(\{\s*activeIssueIds\s*\}\)\)/);
  assert.doesNotMatch(save, /admin_site_state|memberAuth/);
  assert.match(app, /editorialState\.pending = \[\];[\s\S]{0,100}editorialState\.history = \[\];[\s\S]{0,100}editorialState\.approved = \[\];[\s\S]{0,100}editorialState\.archived = \[\]/);
  assert.doesNotMatch(app.slice(app.indexOf('async function refreshAdminOperations'), app.indexOf('function saveEditorialState')), /if\(siteState\?\.payload\)[\s\S]*?Object\.assign\(editorialState,siteState\.payload\)/);
  assert.doesNotMatch(app.slice(app.indexOf('async function refreshAdminOperations'), app.indexOf('function saveEditorialState')), /from\('admin_site_state'\)/);
  assert.match(app, /siseon-topic-candidates-loaded/);
  assert.match(app, /adminOperations\.audit=\[[\s\S]*?contentAudit\.map/);
  assert.match(app, /editorialState\.history/);
});

test('AI review candidates support paged search without replacing unsaved editor fields', () => {
  const review = app.slice(app.indexOf('function renderReviewQueue()'), app.indexOf("window.addEventListener('siseon-topic-candidates-loaded'"));
  assert.match(indexHtml, /id="reviewQueueSearch"/);
  assert.match(indexHtml, /id="reviewQueuePagination"/);
  assert.match(app, /const reviewQueuePageSize = 10/);
  assert.match(review, /draft\.facts[\s\S]*?draft\.voteOptions/);
  assert.match(review, /matchingDrafts\.slice\(\(reviewQueuePage - 1\) \* reviewQueuePageSize, reviewQueuePage \* reviewQueuePageSize\)/);
  assert.match(review, /editorialState\.pending\.find\(\(item\) => item\.id === activeDraftId\)/);
  assert.match(review, /rerenderReviewQueuePreservingEditor/);
  assert.match(review, /dataSignals\?\.coverageSources/);
  assert.match(review, /dataSignals\?\.primarySources/);
  assert.match(review, /draft\.sourceUrl/);
  assert.match(review, /seenSourceUrls/);
  assert.match(app, /editorialFieldNames = \[[^\]]*'source', 'sourceDate', 'sourceUrl'/);
  assert.match(app, /공개 출처의 HTTPS 링크를 확인해 주세요/);
  assert.match(app, /function validateAdminSourceUrl\(\)[\s\S]*?url\.protocol === 'https:'/);
  const approveFlow = app.slice(app.indexOf("document.querySelector('#approveDraftButton')"), app.indexOf("document.querySelector('#publishDraftNowButton')"));
  const publishFlow = app.slice(app.indexOf("document.querySelector('#publishDraftNowButton')"), app.indexOf("document.querySelector('#backButton')"));
  assert.match(approveFlow, /validateAdminSourceUrl\(\)/);
  assert.match(publishFlow, /validateAdminSourceUrl\(\)/);
  assert.match(contentAdmin, /source_date: body\.sourceDate/);
  assert.match(contentAdmin, /source_url: clean\(body\.sourceUrl, 1000\)/);
  assert.match(indexHtml, /id="draftSourceUrl" name="sourceUrl" type="url"[^>]*pattern="https:\/\/.\+"/);
  assert.match(review, /safeHttpsUrl\(source\.url\)/);
  assert.match(review, /rel="noopener noreferrer"/);
  assert.match(review, /검증 가능한 출처 링크가 없습니다/);
  assert.ok(app.includes("document.querySelector('#reviewQueueSearch').addEventListener('input'"));
  assert.match(app, /data-review-queue-page/);
  assert.match(indexHtml, /app\.js\?v=promo-layout-20261215/);
  assert.match(indexHtml, /styles\.css\?v=promo-progress-20261215/);
});

test('audit view queries both server audit sources and keeps errors separate from empty results', () => {
  const refresh = app.match(/async function refreshAdminOperations\(\) \{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(refresh, /from\('admin_audit_log'\)\.select\('id,action,target,reason,created_at',\{count:'exact'\}\).*order\('id',\{ascending:false\}\),1000\)/);
  assert.match(refresh, /from\('content_audit'\)\.select\('id,action,content_id,actor,details,created_at',\{count:'exact'\}\).*order\('id',\{ascending:false\}\),1000\)/);
  assert.match(refresh, /adminAuditSources = \{/);
  assert.match(app, /adminOperations\.auditError/);
  assert.match(app, /운영 기록을 불러오지 못했습니다/);
  assert.match(app, /운영 기록이 없습니다/);
  assert.match(app, /adminListOlderMarkup\('audit', '운영 기록'\)/);
  assert.match(app, /async function loadOlderAdminAudit\(\)/);
  assert.match(app, /일부 목록은 안전 조회 한도에 따라 오래된 항목이 생략됐을 수 있습니다/);
});

test('audit source failure does not fail unrelated admin operations refresh', () => {
  const refresh = app.match(/async function refreshAdminOperations\(\) \{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(refresh, /queries\.slice\(0,8\)\.find\(x=>x\.error\)/);
  assert.match(refresh, /const auditError=auditQueries\[0\]\.error \|\| auditQueries\[1\]\.error/);
  assert.match(refresh, /adminOperations\.auditError=auditError/);
  assert.match(refresh, /adminOperations\.audit=\[/);
  assert.doesNotMatch(refresh, /from\('admin_site_state'\)/);
});

test('admin core data failures replace empty or stale screens with a retry state', () => {
  assert.match(app,/adminOperations\.loadError/);
  assert.match(app,/운영 데이터를 불러오지 못했습니다/);
  assert.match(app,/id="retryAdminLoad"/);
  assert.match(app,/adminOperations\.loadError=null/);
  assert.match(app,/if \(adminOperations\.loadError\) \{/);
  assert.match(app,/badge\.textContent='!';badge\.setAttribute\('aria-label','목록을 불러오지 못했습니다'\)/);
});

test('content audit schema migration creates service writes and admin-only reads', () => {
  assert.match(contentAuditMigration, /create table if not exists public\.content_audit/i);
  assert.match(contentAuditMigration, /action text not null/i);
  assert.match(contentAuditMigration, /content_id uuid/i);
  assert.match(contentAuditMigration, /actor uuid/i);
  assert.match(contentAuditMigration, /details jsonb/i);
  assert.match(contentAuditMigration, /created_at timestamptz/i);
  assert.match(contentAuditMigration, /enable row level security/i);
  assert.match(contentAuditMigration, /create policy content_audit_select_grant[\s\S]*using \(true\)/i);
  assert.match(contentAuditMigration, /create policy content_audit_admin_read_gate[\s\S]*as restrictive[\s\S]*is_siseon_admin\(\)/i);
  assert.match(contentAuditMigration, /drop policy if exists content_audit_select_grant/i);
  assert.match(contentAuditMigration, /drop policy if exists content_audit_admin_read_gate/i);
  assert.doesNotMatch(contentAuditMigration, /for existing_policy in[\s\S]*drop policy/i);
  assert.match(contentAuditMigration, /grant select on public\.content_audit to authenticated/i);
  assert.match(contentAuditMigration, /revoke all on public\.content_audit from service_role/i);
  assert.match(contentAuditMigration, /grant insert, select on public\.content_audit to service_role/i);
  assert.match(contentAuditMigration, /revoke all on public\.content_audit from public, anon, authenticated/i);
});

test('member activity RPC migration revokes anonymous execution but keeps member execution', () => {
  const sql = readFileSync(path.resolve(__dirname, '../supabase/migrations/20261212023347_harden_member_activity_rpc_grants.sql'), 'utf8');
  assert.match(sql, /revoke all on function public\.record_member_visit\(integer\) from public, anon/i);
  assert.match(sql, /revoke all on function public\.record_member_active_seconds\(integer\) from public, anon/i);
  assert.match(sql, /grant execute on function public\.record_member_visit\(integer\) to authenticated/i);
  assert.match(sql, /grant execute on function public\.record_member_active_seconds\(integer\) to authenticated/i);
  assert.doesNotMatch(sql, /record_site_visit(?:_detail)?\(/i);
});

test('member withdrawal reasons are private, admin reads are guarded, and retention is bounded', () => {
  const sql = readFileSync(path.resolve(__dirname, '../supabase/migrations/20261125070408_member_withdrawal.sql'), 'utf8');
  assert.match(sql, /create table private\.withdrawal_history[\s\S]*reason text not null/i);
  assert.match(sql, /revoke all on private\.withdrawal_secret,private\.withdrawn_votes,private\.withdrawal_history from public,anon,authenticated/i);
  assert.match(sql, /if auth\.uid\(\) is null or not public\.is_siseon_admin\(\) then raise exception 'admin_required'/i);
  assert.match(sql, /limit 30 offset greatest\(p_offset,0\)/i);
  assert.match(sql, /grant execute on function public\.withdraw_siseon_member\(text\),public\.get_siseon_withdrawals\(boolean,integer\) to authenticated/i);
  assert.match(sql, /cron\.schedule\('siseon-withdrawal-cleanup','\*\/15 \* \* \* \*'[\s\S]*created_at<now\(\)-interval '90 days'/i);
  assert.match(sql, /expires_at<=now\(\)/i);
});

test('content audit index cleanup removes only the duplicate index', () => {
  const sql = readFileSync(path.resolve(__dirname, '../supabase/migrations/20261212033536_remove_duplicate_content_audit_index.sql'), 'utf8');
  assert.match(sql, /drop index if exists public\.content_audit_recent_idx/i);
  assert.doesNotMatch(sql, /drop index[^;]*content_audit_created_at_idx/i);
});

test('RLS initplan migration wraps only auth context calls and aborts on scope drift', () => {
  const sql = readFileSync(path.resolve(__dirname, '../supabase/migrations/20261212034420_optimize_auth_rls_initplans.sql'), 'utf8');
  assert.match(sql, /replace\(next_qual, 'auth\.uid\(\)', '\(select auth\.uid\(\)\)'\)/i);
  assert.match(sql, /replace\(next_check, 'auth\.uid\(\)', '\(select auth\.uid\(\)\)'\)/i);
  assert.match(sql, /'auth\.role\(\)', '\(select auth\.role\(\)\)'/i);
  assert.match(sql, /if changed_count <> 27 then[\s\S]*raise exception/i);
  assert.match(sql, /alter policy %I on %I\.%I/i);
  assert.doesNotMatch(sql, /drop policy|create policy|grant |revoke /i);
});

test('announcement RLS migration preserves public reads and separates admin writes by command', () => {
  const sql = readFileSync(path.resolve(__dirname, '../supabase/migrations/20261212035003_split_announcement_admin_policies.sql'), 'utf8');
  assert.match(sql, /drop policy if exists announcements_admin_write on public\.announcements/i);
  assert.match(sql, /announcements_admin_insert[\s\S]*for insert to authenticated[\s\S]*with check \(public\.is_siseon_admin\(\)\)/i);
  assert.match(sql, /announcements_admin_update[\s\S]*for update to authenticated[\s\S]*using \(public\.is_siseon_admin\(\)\)[\s\S]*with check \(public\.is_siseon_admin\(\)\)/i);
  assert.match(sql, /announcements_admin_delete[\s\S]*for delete to authenticated[\s\S]*using \(public\.is_siseon_admin\(\)\)/i);
  assert.doesNotMatch(sql, /create policy[^;]*for select/i);
});

test('trigger-only SECURITY DEFINER functions are not directly executable through the API', () => {
  const sql = readFileSync(path.resolve(__dirname, '../supabase/migrations/20261212081103_revoke_trigger_function_api_execution.sql'), 'utf8');
  const normalized = sql.replace(/\s+/g, ' ').toLowerCase();
  for (const signature of [
    'create_siseon_member_profile()',
    'notify_topic_published()',
    'notify_issue_comment()',
    'notify_open_talk_comment()',
  ]) {
    assert.ok(normalized.includes(`revoke execute on function public.${signature} from public, anon, authenticated`));
  }
  assert.doesNotMatch(sql, /grant execute/i);
});

test('issue post read RLS optimization preserves visibility rules and caches auth.uid per query', () => {
  const sql = readFileSync(path.resolve(__dirname, '../supabase/migrations/20261212081746_optimize_issue_post_read_policy.sql'), 'utf8');
  assert.match(sql, /alter policy issue_post_read_after_vote on public\.issue_posts[\s\S]*using/i);
  assert.match(sql, /public\.is_siseon_admin\(\)/i);
  assert.match(sql, /status\s*=\s*'published'/i);
  assert.match(sql, /not public\.is_topic_hidden\(topic_id\)/i);
  assert.match(sql, /v\.topic_id\s*=\s*issue_posts\.topic_id/i);
  assert.match(sql, /v\.user_id\s*=\s*\(select auth\.uid\(\)\)/i);
  assert.match(sql, /or public\.is_topic_archived\(topic_id\)/i);
  assert.doesNotMatch(sql, /v\.user_id\s*=\s*auth\.uid\(\)/i);
});

test('legacy visit detail RPC is revoked while anonymous aggregate tracking remains in use', () => {
  const sql = readFileSync(path.resolve(__dirname, '../supabase/migrations/20261212082510_revoke_legacy_visit_detail_rpc.sql'), 'utf8');
  const app = readFileSync(path.resolve(__dirname, '../app.js'), 'utf8');
  assert.match(sql, /revoke execute on function public\.record_site_visit_detail\(uuid,\s*text,\s*text\)\s+from public, anon, authenticated/i);
  assert.doesNotMatch(sql, /grant execute/i);
  assert.match(app, /memberAuth\.rpc\('record_site_visit'/i);
  assert.doesNotMatch(app, /record_site_visit_detail/i);
});

test('temporary topic hiding preserves data, blocks member access, and supports audited restoration', () => {
  assert.match(reversibleTopicMigration, /add column if not exists hidden_at timestamptz/i);
  assert.match(reversibleTopicMigration, /'archived',\s*'hidden'/i);
  assert.match(reversibleTopicMigration, /function public\.admin_set_topic_visibility/i);
  assert.match(reversibleTopicMigration, /where t\.id=p_topic_id for update/i);
  assert.match(reversibleTopicMigration, /update public\.topic_candidates set status='hidden',hidden_at=v_now/i);
  assert.match(reversibleTopicMigration, /set status='approved',hidden_at=null/i);
  assert.match(reversibleTopicMigration, /insert into public\.content_audit/i);
  assert.match(reversibleTopicMigration, /revoke all on function public\.admin_set_topic_visibility[\s\S]*?from public, anon, authenticated/i);
  assert.match(reversibleTopicMigration, /grant execute on function public\.admin_set_topic_visibility[\s\S]*?to service_role/i);
  assert.match(reversibleTopicMigration, /public\.is_topic_hidden\(p_topic_id\)/);
  assert.match(reversibleTopicMigration, /not public\.is_topic_hidden\(topic_id\)/);
  assert.match(reversibleTopicMigration, /old\.status is distinct from 'hidden'/);
  assert.match(app, /임시 숨김 · 관리자 검토/);
  assert.match(app, /투표 기간 중 공개 복구/);
});

test('topic lifecycle state changes use one audited database transaction', () => {
  const migration = readFileSync(path.resolve(__dirname, '../supabase/migrations/20261212055350_atomic_topic_lifecycle_actions.sql'), 'utf8');
  const handler = readFileSync(path.resolve(__dirname, '../supabase/functions/content-admin/index.ts'), 'utf8');
  assert.match(migration, /create or replace function public\.admin_manage_topic_lifecycle/i);
  assert.match(migration, /for update/i);
  assert.match(migration, /insert into public\.content_audit[\s\S]*?return jsonb_build_object/i);
  assert.match(migration, /grant execute on function public\.admin_manage_topic_lifecycle[\s\S]*to service_role/i);
  assert.match(migration, /p_action in \('reject', 'publish-now', 'archive', 'delete'\)[\s\S]*?role = 'admin'/i);
  assert.match(migration, /p_action = 'expire'[\s\S]*?v_topic\.expires_at > v_now/i);
  assert.match(handler, /p_action: 'publish-now', p_topic_id: id, p_actor: actor\.id/);
  assert.match(handler, /p_action: nextAction, p_topic_id: id, p_actor: actor\.id/);
  assert.match(handler, /p_action: 'reject', p_topic_id: body\.id, p_actor: actor\.id/);
  assert.match(handler, /p_action: 'expire', p_topic_id: row\.id, p_actor: null/);
  assert.match(handler, /p_action: 'publish-scheduled', p_topic_id: due\.id, p_actor: null/);
  const lifecycle = handler.slice(handler.indexOf('async function runTopicSchedule()'), handler.indexOf('async function markScheduleRun'));
  assert.doesNotMatch(lifecycle, /from\('content_audit'\)\.insert/);
});

test('all admin post moderation uses one RPC for post and audit changes', () => {
  const handler = app.match(/async function handleAdminAction\(action, id\) \{[\s\S]*?\n\}/)?.[0] || '';
  const branch = handler.match(/else if \(\['hide-post', 'delete-post', 'restore-post', 'dismiss-report'\]\.includes\(action\)\) \{[\s\S]*?(?=\n  \} else if \(action\.startsWith\()/)?.[0] || '';
  assert.match(branch, /persistAdminModeration\(\{targetType:report\.targetType,targetId:report\.postId,reportId:report\.id,action,reason:reason\.trim\(\)\}\)/);
  assert.match(branch, /adminOperations\.reports\.filter\(item=>item\.issueId===report\.issueId&&item\.postId===report\.postId\)\.forEach\(item=>\{item\.postStatus=postStatusLabel;\}\)/);
  assert.match(branch, /report\.status=action==='dismiss-report'\?'위반 아님':'조치 완료'/);
  assert.match(branch, /if\(action!=='dismiss-report'\)\{[\s\S]*?adminOperations\.hiddenDiscussionPosts\s*=/);
  assert.doesNotMatch(branch, /memberAuth\.from\('(open_talk_posts|issue_posts|user_reports)'\)\.update/);
  assert.doesNotMatch(branch, /await logAdminAction/);
  assert.match(reportModerationMigration, /create or replace function public\.admin_moderate_post/i);
  assert.match(reportModerationMigration, /security invoker/i);
  assert.match(reportModerationMigration, /for update/i);
  assert.match(reportModerationMigration, /update public\.user_reports/i);
  assert.match(reportModerationMigration, /insert into public\.admin_audit_log/i);
  assert.match(reportModerationMigration, /returning id, action, target, reason, created_at into audit_row/i);
  assert.match(reportModerationMigration, /'audit_entry', jsonb_build_object/i);
  assert.match(reportModerationMigration, /revoke all on function public\.admin_moderate_post/i);
  assert.match(reportModerationMigration, /grant execute on function public\.admin_moderate_post/i);
  const helper = app.match(/async function persistAdminModeration\([\s\S]*?\n\}/)?.[0] || '';
  assert.match(helper, /memberAuth\.rpc\('admin_moderate_post'/);
  assert.match(helper, /isValidAdminModerationResponse\(result,\{targetType,targetId,reportId,action\}\)/);
  const validatorSource=app.match(/function isValidAdminModerationResponse\([\s\S]*?\n\}/)?.[0]||'';
  assert.ok(validatorSource);
  const validate=new Function(`${validatorSource}; return isValidAdminModerationResponse;`)();
  const response={report_id:'report-1',report_status:'resolved',target_type:'issue_post',target_id:'post-1',post_status:'hidden',audit_entry:{action:'게시글 숨김',target:'issue_post:post-1',created_at:'2026-12-12T00:00:00.000Z'}};
  const request={targetType:'issue_post',targetId:'post-1',reportId:'report-1',action:'hide-post'};
  assert.equal(validate(response,request),true);
  const actionCases=[
    ['hide-post','hidden','resolved','게시글 숨김'],
    ['delete-post','removed','resolved','게시글 삭제(복구 가능)'],
    ['restore-post','published','resolved','게시글 복구'],
    ['dismiss-report',null,'dismissed','위반 아님 처리']
  ];
  for(const [action,postStatus,reportStatus,auditAction] of actionCases){
    const actionResponse={...response,post_status:postStatus,report_status:reportStatus,audit_entry:{...response.audit_entry,action:auditAction}};
    assert.equal(validate(actionResponse,{...request,action}),true,`${action} response should validate`);
  }
  assert.equal(validate({...response,target_id:'different-post'},request),false);
  assert.equal(validate({...response,target_type:'open_talk_post'},request),false);
  assert.equal(validate({...response,audit_entry:{...response.audit_entry,target:'issue_post:different-post'}},request),false);
  assert.equal(validate({...response,audit_entry:{...response.audit_entry,created_at:'invalid'}},request),false);
  const auditCommit = app.match(/function commitAdminModerationAudit\(result\) \{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(auditCommit, /adminOperations\.audit\.unshift/);
  const discussionAction = app.match(/const discussionAction = event\.target\.closest\('\[data-discussion-action\]'\)[\s\S]*?\n  \}/)?.[0] || '';
  const openTalkAction = app.match(/const talkAction = event\.target\.closest\('\[data-open-talk-action\]'\)[\s\S]*?\n  \}/)?.[0] || '';
  assert.match(discussionAction, /persistAdminModeration/);
  assert.match(openTalkAction, /persistAdminModeration/);
  assert.doesNotMatch(discussionAction, /memberAuth\.from\('issue_posts'\)\.update/);
  assert.doesNotMatch(openTalkAction, /memberAuth\.from\('open_talk_posts'\)\.update/);
  assert.match(app, /신고 검토로 이동/);
  const reportsRenderer = app.match(/\} else if \(page === 'reports'\) \{[\s\S]*?(?=\n  \} else if \(page === 'inquiries')/)?.[0] || '';
  assert.match(reportsRenderer, /const actionable = \['미검토', '검토 중'\]\.includes\(report\.status\)/);
  assert.match(reportsRenderer, /처리가 완료된 신고입니다/);
});

test('seven-day member suspensions have an exact expiry across database gates and admin UI', () => {
  assert.match(memberModerationMigration, /next_suspended_until := now\(\) \+ interval '7 days'/i);
  assert.match(memberModerationMigration, /'suspended_until', next_suspended_until/i);
  assert.match(app, /action==='suspend-member'&&!result\?\.suspended_until/);
  assert.match(app, /정지 기간 만료/);
  assert.match(app, /suspendedUntil: row\.suspended_until/);
  assert.match(suspensionExpiryMigration, /add column if not exists suspended_until timestamptz/i);
  assert.match(suspensionExpiryMigration, /old\.suspended_until\)/i);
  assert.match(suspensionExpiryMigration, /profile_status = 'suspended'[\s\S]*profile_suspended_until is null or profile_suspended_until > now\(\)/i);
  assert.match(suspensionExpiryMigration, /public\.change_topic_vote/i);
  assert.match(suspensionExpiryMigration, /function private\.guard_issue_reaction_window\(\)[\s\S]*?security definer[\s\S]*?set search_path\s*=\s*''[\s\S]*?profile_status = 'suspended'[\s\S]*?profile_suspended_until > now\(\)/i);
  assert.match(suspensionExpiryMigration, /revoke execute on function private\.guard_issue_reaction_window\(\) from public, anon, authenticated/i);
  assert.match(suspensionExpiryMigration, /create trigger guard_issue_reaction_window before insert or update or delete on public\.post_reactions/i);
  assert.match(suspensionExpiryMigration, /tgtype = 23/);
  assert.match(suspensionExpiryMigration, /tgtype = 31/);
  assert.match(suspensionExpiryMigration, /현재 계정으로는 반응을 남길 수 없습니다/);
  assert.match(suspensionExpiryMigration, /m\.suspended_until<=now\(\)/i);
  assert.match(suspensionExpiryMigration, /create policy interests_self_insert/i);
  assert.match(suspensionExpiryMigration, /finish_member_suggestions/i);
  assert.match(suspensionExpiryMigration, /expire_member_suspensions/i);
  assert.match(suspensionExpiryMigration, /cron\.schedule/i);
  assert.match(suspensionExpiryMigration, /revoke execute on function private\.guard_member_writes\(\) from public, anon, authenticated/i);
  assert.match(suspensionExpiryMigration, /grant execute on function public\.change_topic_vote\(uuid,text\) to authenticated/i);
  assert.match(suspensionExpiryMigration, /회원 7일 정지 자동 해제/i);
});

test('warning clears the suspension expiry through the atomic moderation RPC and cache key advances', () => {
  assert.match(memberModerationMigration, /when 'warn-member' then[\s\S]*?next_status := 'warned';[\s\S]*?next_suspended_until := null;/);
  assert.match(indexHtml, /app\.js\?v=promo-layout-20261215/);
});

test('late public community refresh cannot overwrite admin lists after admin verification', async () => {
  const refresh = app.match(/async function refreshCommunityFromSupabase\(\) \{[\s\S]*?\n\}/)?.[0] || '';
  assert.ok(refresh);
  const pending = {};
  const context = {
    isVerifiedAdmin: false,
    isMemberSignedIn: () => false,
    memberSession: null,
    adminOperations: {
      openTalkPosts: [{ id: 'admin-talk', status: 'hidden' }],
      topicSuggestions: [{ id: 'admin-suggestion', status: '후보 등록됨', candidateId: 'candidate-1' }]
    },
    memberInterestedSuggestions: new Set(),
    communitySuggestionCounts: new Map(),
    memberAuth: {
      from(table) {
        const query = {
          select() { return this; },
          eq() { return this; },
          in() { return this; },
          order() { return this; },
          limit() { return this; },
          then(resolve) { pending[table] = resolve; }
        };
        return query;
      },
      rpc: async () => ({ data: [], error: null })
    },
    renderHomeCommunityBoard() {},
    renderOpenTalkList() {},
    renderTopicSuggestions() {},
    console: { warn() {} }
  };
  const invoke = runInNewContext(refresh + '\nrefreshCommunityFromSupabase', context);
  const loading = invoke();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(typeof pending.open_talk_posts, 'function');
  assert.equal(typeof pending.topic_suggestions, 'function');

  context.isVerifiedAdmin = true;
  pending.open_talk_posts({ data: [{ id: 'public-talk', status: 'published' }], error: null });
  pending.topic_suggestions({ data: [{ id: 'public-suggestion', status: 'pending' }], error: null });
  await loading;

  assert.deepEqual(context.adminOperations.openTalkPosts, [{ id: 'admin-talk', status: 'hidden' }]);
  assert.deepEqual(context.adminOperations.topicSuggestions, [{ id: 'admin-suggestion', status: '후보 등록됨', candidateId: 'candidate-1' }]);
});

test('older reports resolve their targets and preserve the original cursor and status', () => {
  const mapper = app.match(/function mapAdminReport\([\s\S]*?\n\}/)?.[0];
  assert.ok(mapper);
  const map = runInNewContext(mapper + '\nmapAdminReport');
  const row = { id: 'report', target_type: 'issue_post', target_id: 'post', status: 'pending', created_at: '2026-12-15T01:00:00.123456+00:00' };
  const mapped = map(row, new Map([['issue_post:post', { owner: 'member', status: 'hidden', topicId: 'topic' }]]));
  assert.equal(mapped.memberId, 'member');
  assert.equal(mapped.postStatus, '숨김');
  assert.equal(mapped.createdAt, row.created_at);
  assert.equal(mapped.issueId, 'topic-topic');
  assert.equal(map(row, new Map()).postStatus, '상태 확인 불가');
  const loader = app.slice(app.indexOf('async function loadOlderSupportRecords(key)'), app.indexOf('function rerenderAdminList(key)'));
  assert.match(loader, /loadReportedTargets\(memberAuth, rows, \[\], \[\]\)/);
  assert.match(loader, /mapAdminReport\(row, targets\)/);
  assert.match(app, /adminListOlderMarkup\('reports', '신고'\)/);
});

test('post moderation uses the stored visibility even when there is no report', () => {
  const { adminPostVisibilityAction } = require('../admin-operations.js');
  assert.equal(adminPostVisibilityAction('공개'), 'hide');
  assert.equal(adminPostVisibilityAction('숨김'), 'restore');
  assert.equal(adminPostVisibilityAction('삭제됨'), 'restore');
  assert.equal(adminPostVisibilityAction('상태 확인 불가'), null);
  assert.match(app, /adminPostVisibilityAction\(item\.status\)/);
  assert.match(app, /if \(discussionPost\) discussionPost\.status = postStatusLabel/);
});

test('admin queue counts use exact server counts and preserve failed counts as unknown', async () => {
  const { loadAdminQueueCounts } = require('../admin-operations.js');
  const calls = [];
  const client = { from(table) {
    const query = {};
    for (const method of ['select','eq','or','not']) query[method] = (...args) => { calls.push([table,method,...args]); return query; };
    query.then = (resolve, reject) => Promise.resolve(table === 'user_reports' ? { error: true } : { count: 1201, error: null }).then(resolve, reject);
    return query;
  } };
  const counts = await loadAdminQueueCounts(client);
  assert.equal(counts.reports, null);
  assert.equal(counts.inquiries, 1201);
  assert.equal(counts.talk, 1201);
  assert.equal(calls.filter(x => x[1] === 'select' && x[3]?.head && x[3]?.count === 'exact').length, 5);
  assert.ok(calls.some(x => x[0] === 'topic_suggestions' && x[1] === 'not' && x[2] === 'qualified_at'));
});

test('audit history uses independent stable cursors and respects the server row cap', async () => {
  const { loadOlderAuditSource } = require('../admin-operations.js');
  const calls = [];
  const query = {};
  for (const method of ['select','or','order']) query[method] = (...args) => { calls.push([method,...args]); return query; };
  query.limit = async (limit) => { calls.push(['limit',limit]); return { data: [{ id: 9, created_at: '2026-12-14T00:00:00Z' }], count: 3 }; };
  const client = { from(table) { assert.equal(table, 'content_audit'); return query; } };
  const result = await loadOlderAuditSource(client, 'content', { id: 10, created_at: '2026-12-15T00:00:00.123456+00:00' });
  assert.equal(result.hasMore, true);
  assert.ok(calls.some(c => c[0] === 'or' && c[1].includes('id.lt.10') && c[1].includes('.123456')));
  assert.deepEqual(calls.filter(c => c[0] === 'order').map(c => c[1]), ['created_at','id']);
  await assert.rejects(loadOlderAuditSource(client, 'content', { id: 1, created_at: 'invalid' }));
  await assert.rejects(loadOlderAuditSource(client, 'other', { id: 1, created_at: '2026-12-15T00:00:00Z' }));
});

test('community history preserves status and never invents comment or interest counts', () => {
  const mapper = app.match(/function mapAdminCommunityRow\([\s\S]*?\n\}/)?.[0];
  assert.ok(mapper);
  const map = runInNewContext(mapper + '\nmapAdminCommunityRow');
  assert.equal(map('discussion-management', { status: 'hidden', topic_id: 'topic' }).status, '숨김');
  assert.equal(map('topic-suggestions', { status: 'pending' }).interestCount, null);
  assert.equal(map('open-talk', { status: 'unknown' }).status, '상태 확인 불가');
  assert.match(app, /mapped\.comments = null/);
  assert.match(app, /async function loadOlderAdminCommunity\(key\)/);
  assert.match(app, /async function loadAdminTalkComments\(id\)/);
});


test('promotion issue IDs match both UI and database formats', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'content-automation.js'), 'utf8');
  const declaration = source.match(/function normalizePromoIssueId\(value\) \{[^\n]+/)[0];
  const normalize = require('node:vm').runInNewContext('(' + declaration + ')');
  const id = '57e14ac9-7391-4af5-9ffb-870defb6ef5f';
  assert.equal(normalize('topic-' + id), normalize(id));
  assert.notEqual(normalize('topic-' + id), normalize('another-id'));
});


test('promotion background captions use the brief without requiring a source URL', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'content-automation.js'), 'utf8');
  const helper = source.slice(source.indexOf('function backgroundCaption('), source.indexOf('function renderContent('));
  const caption = require('node:vm').runInNewContext('(' + helper + ')');
  assert.equal(caption({summary:'상황을 설명합니다.\n\n확인된 사실\n• 추가 조건'}), '상황을 설명합니다.');
  assert.equal(caption({summary:'확인된 사실\n• 확인된 조건'}), '확인된 조건');
  assert.ok(caption({summary:'가'.repeat(180)}).length <= 140);
  assert.equal(caption({summary:'최근 문제가 되고 있습니다. 실제 상황이 확인됐습니다.',title:'어떤 기준을 적용할까요?'}), '실제 상황이 확인됐습니다. 어떤 기준을 적용할까요?');
});

test('social card plans keep the title and participation question around 1–3 issue cards', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'content-automation.js'), 'utf8');
  const helper = source.slice(source.indexOf('function backgroundCaption('), source.indexOf('function renderContent('));
  const plan = source.slice(source.indexOf('function socialCardPlan('), source.indexOf('function makeSocialCardSet('));
  const build = require('node:vm').runInNewContext(helper + '\n' + plan + '\nsocialCardPlan');
  for (const count of [3, 4, 5]) {
    const cards = build({title:'어떤 기준일까?',summary:'확인된 상황입니다.',forView:'강화 의견',againstView:'완화 의견'}, count, 'instagram');
    assert.equal(cards.length, count);
    assert.equal(cards[0].heading, '어떤 기준일까?');
    assert.equal(cards[count-1].heading, '당신의 선택은?');
    assert.ok(cards[1].heading.includes('쟁점'));
  }
});
