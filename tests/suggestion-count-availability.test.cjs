const test = require('node:test');
const assert = require('node:assert/strict');
const { summarizeSuggestionInterests } = require('../admin-operations.js');

test('suggestion counts reject partial and failed data and respect suspension expiry', () => {
  const members = { data: [
    { user_id: 'a', status: 'active' }, { user_id: 'b', status: 'warned' },
    { user_id: 'c', status: 'suspended', suspended_until: '2026-01-01T00:00:00Z' },
    { user_id: 'd', status: 'suspended', suspended_until: '2028-01-01T00:00:00Z' },
    { user_id: 'e', status: 'deleted' }
  ] };
  const interests = { data: ['a','b','c','d','e'].map(user_id => ({ user_id, suggestion_id: 's' })) };
  const now = Date.parse('2026-12-16T00:00:00Z');
  assert.equal(summarizeSuggestionInterests(members, interests, true, now).get('s'), 3);
  assert.equal(summarizeSuggestionInterests(members, interests, false, now).get('s'), 2);
  for (const partial of [{ ...members, truncated: true }, { error: Error('offline') }, null]) {
    assert.equal(summarizeSuggestionInterests(partial, interests, true, now), null);
  }
  assert.equal(summarizeSuggestionInterests(members, { ...interests, truncated: true }, true, now), null);
});
