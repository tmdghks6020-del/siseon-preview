const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { loadReportedTargets } = require('../admin-operations.js');

test('missing or failed report target lookups cannot imply zero member reports', async () => {
  const reports = [{ target_type: 'issue_post', target_id: 'post' }];
  for (const response of [{ error: { message: 'denied' } }, { data: [] }, null]) {
    const client = { from() { return { select() { return this; }, async in() { if (!response) throw Error('offline'); return response; } }; } };
    assert.equal((await loadReportedTargets(client, reports, [], [])).incomplete, true);
  }
  const client = { from() { return { select() { return this; }, async in() { return { data: [{ id: 'post', author_id: 'member' }] }; } }; } };
  assert.equal((await loadReportedTargets(client, reports, [], [])).incomplete, false);
  const app = readFileSync(path.join(__dirname, '../app.js'), 'utf8');
  assert.match(app, /reportTargetsIncomplete \? null : adminOperations\.reports/);
  assert.match(app, /member\.reports === null \? '확인 불가'/);
});
