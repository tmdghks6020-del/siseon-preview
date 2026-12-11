const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { persistBeforeCommit, normalizeAdminComments } = require('../admin-operations.js');
const app = readFileSync(path.resolve(__dirname, '..', 'app.js'), 'utf8');
const indexHtml = readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');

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

test('admin comment query errors remain distinguishable from a legitimately empty comment list', () => {
  assert.equal(normalizeAdminComments({ data: null, error: new Error('RLS rejected') }), null);
  assert.deepEqual(normalizeAdminComments({ data: [], error: null }), []);
  assert.deepEqual(normalizeAdminComments({ data: [{ id: 'comment-1' }], error: null }), [{ id: 'comment-1' }]);
  assert.match(app, /if\(loadedTalkComments===null\) adminOperations\.openTalkPosts\.forEach\(post=>\{post\.comments=null;\}\)/);
  assert.match(app, /const commentsAvailable = Array\.isArray\(item\.comments\)/);
  assert.match(app, /댓글 확인 불가/);
  assert.match(app, /댓글을 불러오지 못했습니다\. 새로고침 후 다시 확인해 주세요\./);
});

test('admin script changes use fresh browser cache keys', () => {
  assert.match(indexHtml, /content-automation\.js\?v=admin-settings-label-20261211/);
  assert.match(indexHtml, /admin-operations\.js\?v=admin-comments-20261210/);
  assert.match(indexHtml, /app\.js\?v=admin-comments-20261210/);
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
  const issueWrite = app.indexOf("const update=await memberAuth.from('issue_posts')");
  const issueLocalCommit = app.indexOf('adminOperations.hiddenDiscussionPosts =', issueWrite);
  const talkWrite = app.indexOf("memberAuth.from('open_talk_posts').update({status:hidden?'hidden':'published'})");
  const talkLocalCommit = app.indexOf("post.status = hidden ? '숨김' : '공개'", talkWrite);
  assert.ok(issueWrite >= 0 && issueLocalCommit > issueWrite, 'issue post state commits after its awaited Supabase update');
  assert.match(app.slice(issueWrite, issueLocalCommit), /if\(update\.error\)[\s\S]{0,100}?return/);
  assert.ok(talkWrite >= 0 && talkLocalCommit > talkWrite, 'open talk state commits after its awaited Supabase update');
  assert.match(app.slice(talkWrite, talkLocalCommit), /if\(error\)[\s\S]{0,100}?return/);
});

test('member moderation and role changes verify a returned row', () => {
  assert.equal((app.match(/\.select\('user_id'\)\.single\(\)/g) || []).length, 3);
  assert.match(app, /member_profiles'\)\.select\('user_id,nickname,status,trust_level,created_at',\{count:'exact'\}\)/);
  assert.match(app, /memberTotalCount=queries\[0\]\.count \?\? members\.length/);
  assert.match(app, /id="memberStatusFilter"><option>전체<\/option><option>정상<\/option><option>주의<\/option><option>7일 정지<\/option><option>탈퇴<\/option>/);
  assert.match(app, /\['주의','7일 정지'\]\.includes\(m\.status\)/);
});
