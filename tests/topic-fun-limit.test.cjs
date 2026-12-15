const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('hypothetical generation exposes a one-candidate option and caps persisted results', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  const edge = fs.readFileSync('supabase/functions/content-admin/index.ts', 'utf8');
  assert.match(html, /option value="fun"/);
  assert.match(edge, /mode === 'fun' \? normalized\.candidates\.slice\(0, 1\) : normalized\.candidates/);
});
