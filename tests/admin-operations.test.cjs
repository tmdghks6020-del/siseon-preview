const test = require('node:test');
const assert = require('node:assert/strict');
const { persistBeforeCommit } = require('../admin-operations.js');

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
