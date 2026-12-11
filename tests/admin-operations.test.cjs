const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { persistBeforeCommit, persistAdminAuditAction, setAuditWarning, hasAuditWarning, normalizeAdminComments, summarizePollIntro, fetchPagedRows, setAdminBadgeCount, summarizeIntegrationStates } = require('../admin-operations.js');
const app = readFileSync(path.resolve(__dirname, '..', 'app.js'), 'utf8');
const indexHtml = readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const contentAuditMigrationPath = path.resolve(__dirname, '..', 'supabase/migrations/202612110002_content_audit.sql');
const contentAuditMigration = require('node:fs').existsSync(contentAuditMigrationPath) ? readFileSync(contentAuditMigrationPath, 'utf8') : '';
const reportModerationMigrationPath = path.resolve(__dirname, '..', 'supabase/migrations/202612110003_admin_moderate_report.sql');
const reportModerationMigration = require('node:fs').existsSync(reportModerationMigrationPath) ? readFileSync(reportModerationMigrationPath, 'utf8') : '';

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
  assert.equal((app.match(/setAdminBadgeCount\(/g) || []).length, 7);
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

test('admin audit failures are surfaced and every completed admin action awaits its log result', () => {
  const logger = app.match(/async function logAdminAction\([\s\S]*?\n\}/)?.[0] || '';
  assert.match(logger, /persistAdminAuditAction/);
  assert.match(logger, /onFailure:[\s\S]*?showUserActionToast/);
  assert.match(logger, /onSaved:[\s\S]*?adminOperations\.audit\.unshift/);
  const calls = app.split(/\r?\n/).filter((line) => /logAdminAction\(/.test(line) && !/function logAdminAction/.test(line));
  assert.ok(calls.length >= 10);
  assert.ok(calls.every((line) => /await logAdminAction\(/.test(line)));
  assert.match(app, /hasAuditWarning\(window\.sessionStorage\)/);
  assert.match(app, /setAuditWarning\(window\.sessionStorage, true\)/);
  assert.match(app, /id="acknowledgeAuditWriteError"/);
  assert.match(app, /setAuditWarning\(window\.sessionStorage, false\)/);
});

test('announcement deletion does not replace an audit warning with a success toast', () => {
  const actions = app.slice(app.indexOf("const announcementAction = event.target.closest('[data-announcement-action]')"), app.indexOf("const pageButton = event.target.closest('[data-admin-page]')"));
  assert.match(actions, /auditSaved = await logAdminAction\('공지 삭제'/);
  assert.match(actions, /if \(action === 'delete' && auditSaved\) showUserActionToast\('공지를 삭제했습니다\.'\)/);
});

test('admin comment query errors remain distinguishable from a legitimately empty comment list', () => {
  assert.equal(normalizeAdminComments({ data: null, error: new Error('RLS rejected') }), null);
  assert.deepEqual(normalizeAdminComments({ data: [], error: null }), []);
  assert.deepEqual(normalizeAdminComments({ data: [{ id: 'comment-1' }], error: null }), [{ id: 'comment-1' }]);
  assert.match(app, /if\(loadedTalkComments===null\) adminOperations\.openTalkPosts\.forEach\(post=>\{post\.comments=null;\}\)/);
  assert.match(app, /const commentsAvailable = Array\.isArray\(item\.comments\)/);
  assert.match(app, /댓글 확인 불가/);
  assert.match(app, /댓글을 불러오지 못했습니다\. 새로고침 후 다시 확인해 주세요\./);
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

test('poll summary keeps decimal percentages intact and ends with a visible ellipsis when shortened', () => {
  const source = '두경부암 환자를 대상으로 한 임상시험에서 병용 요법이 29.3%의 병리학적 반응을 보였다. 전문가들은 표준 치료를 대체하려면 더 많은 근거가 필요하다고 설명했다.';
  assert.equal(summarizePollIntro(source), '두경부암 환자를 대상으로 한 임상시험에서 병용 요법이 29.3%의 병리학적 반응을 보였다.');
  const longSource = `이 수치는 29.3%이며 ${'충분한 설명을 덧붙여 문장 길이를 늘립니다 '.repeat(12)}끝까지 확인해야 합니다.`;
  const shortened = summarizePollIntro(longSource);
  assert.ok(shortened.endsWith('…'));
  assert.ok(!/\d\.$/.test(shortened));
});

test('admin script changes use fresh browser cache keys', () => {
  assert.match(indexHtml, /content-automation\.js\?v=admin-ai-cost-estimate-20261211/);
  assert.match(indexHtml, /admin-operations\.js\?v=admin-ai-runtime-state-20261211/);
  assert.match(indexHtml, /app\.js\?v=admin-moderation-rpc-20261211/);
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
  assert.equal((app.match(/\.select\('user_id'\)\.single\(\)/g) || []).length, 3);
  assert.match(app, /member_profiles'\)\.select\('user_id,nickname,status,trust_level,created_at',\{count:'exact'\}\)/);
  assert.match(app, /memberTotalCount=queries\[0\]\.count \?\? members\.length/);
  assert.match(app, /id="memberStatusFilter"><option>전체<\/option><option>정상<\/option><option>주의<\/option><option>7일 정지<\/option><option>탈퇴<\/option>/);
  assert.match(app, /\['주의','7일 정지'\]\.includes\(m\.status\)/);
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

test('audit view queries both server audit sources and keeps errors separate from empty results', () => {
  const refresh = app.match(/async function refreshAdminOperations\(\) \{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(refresh, /paged\(\(\)=>memberAuth\.from\('admin_audit_log'\)\.select\('action,target,reason,created_at'\)\.order\('created_at',\{ascending:false\}\),1000\)/);
  assert.match(refresh, /paged\(\(\)=>memberAuth\.from\('content_audit'\)\.select\('action,content_id,actor,details,created_at'\)\.order\('created_at',\{ascending:false\}\),1000\)/);
  assert.match(refresh, /\.sort\(\(a,b\)=>new Date\(b\.at\)-new Date\(a\.at\)\)\.slice\(0,2000\)/);
  assert.match(app, /adminOperations\.auditError/);
  assert.match(app, /운영 기록을 불러오지 못했습니다/);
  assert.match(app, /운영 기록이 없습니다/);
  assert.match(app, /회원·커뮤니티 및 안건 운영 기록을 원천별 최대 1,000건까지 표시합니다/);
  assert.match(app, /최대 2,000건 표시/);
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

test('all admin post moderation uses one RPC for post and audit changes', () => {
  const handler = app.match(/async function handleAdminAction\(action, id\) \{[\s\S]*?\n\}/)?.[0] || '';
  const branch = handler.match(/else if \(\['hide-post', 'delete-post', 'restore-post', 'dismiss-report'\]\.includes\(action\)\) \{[\s\S]*?(?=\n  \} else if \(action\.startsWith\()/)?.[0] || '';
  assert.match(branch, /persistAdminModeration\(\{targetType:report\.issueId==='open-talk'\?'open_talk_post':'issue_post',targetId:report\.postId,reportId:report\.id,action,reason:reason\.trim\(\)\}\)/);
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
  assert.match(helper, /audit_entry/);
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
