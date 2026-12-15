const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('content-automation.js', 'utf8');
const start = source.indexOf('    supabase.auth.onAuthStateChange(');
const end = source.indexOf('\n    });', start) + '\n    });'.length;
const callback = source.slice(start, end);

function harness() {
  const events = [], timers = [], requests = [];
  let listener;
  const context = {
    supabase: { auth: { onAuthStateChange(fn) { listener = fn; } } },
    window: { dispatchEvent(e) { events.push(e.type); }, SISEON_TOPIC_ADMIN: { async list() {} } },
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options?.detail; } },
    document: { querySelector() { return null; } },
    renderAuthState() {},
    setTimeout(fn) { timers.push(fn); },
    call() { return new Promise((resolve, reject) => requests.push({ resolve, reject })); }
  };
  vm.createContext(context);
  vm.runInContext('let currentUser = null, isAdmin = false, adminAuthRevision = 0;\n' + callback, context);
  return { events, timers, requests, change: (event, id) => listener(event, id ? { user: { id } } : null),
    admin: () => vm.runInContext('isAdmin', context) };
}

test('late admin verification cannot restore a signed-out session', async () => {
  const h = harness();
  h.change('SIGNED_IN', 'admin');
  const pending = h.timers.shift()();
  h.change('SIGNED_OUT', null);
  await h.timers.shift()();
  h.requests[0].resolve();
  await pending;
  assert.equal(h.admin(), false);
  assert.equal(h.events.includes('siseon-admin-authenticated'), false);
});

test('account switch ignores the previous verification result', async () => {
  const h = harness();
  h.change('SIGNED_IN', 'first');
  const first = h.timers.shift()();
  h.change('SIGNED_IN', 'second');
  const second = h.timers.shift()();
  h.requests[1].reject(new Error('denied'));
  await second;
  h.requests[0].resolve();
  await first;
  assert.equal(h.admin(), false);
  assert.equal(h.events.includes('siseon-admin-authenticated'), false);
});

test('verified session can open the admin view', async () => {
  const h = harness();
  h.change('SIGNED_IN', 'admin');
  const pending = h.timers.shift()();
  h.requests[0].resolve();
  await pending;
  assert.equal(h.admin(), true);
  assert.equal(h.events.at(-1), 'siseon-admin-authenticated');
});

test('initial member authentication does not trigger an admin sign-out navigation', async () => {
  const h = harness();
  h.change('SIGNED_IN', 'member');
  const pending = h.timers.shift()();
  h.requests[0].reject(new Error('denied'));
  await pending;
  assert.equal(h.events.includes('siseon-admin-signed-out'), false);
  assert.equal(h.admin(), false);
});

test('admin data refresh discards responses from a revoked session', () => {
  const app = fs.readFileSync('app.js', 'utf8');
  assert.match(app, /const revision=\+\+adminDataRevision/);
  assert.match(app, /const isCurrent=\(\)=>isVerifiedAdmin&&revision===adminDataRevision/);
  assert.ok((app.match(/if\(!isCurrent\(\)\)return;/g) || []).length >= 4);
  assert.match(app, /'siseon-admin-signed-out', \(\) => \{\s*adminDataRevision\+\+/);
});
