import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const parse = path => ts.createSourceFile(path, readFileSync(new URL(path, import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const auth = parse('../src/context/AuthContext.tsx');
const edge = parse('../supabase/functions/invite-user/index.ts');
function find(root, predicate) {
  let found;
  function visit(node) { if (predicate(node)) found = node; else ts.forEachChild(node, visit); }
  visit(root); assert.ok(found); return found;
}
const helper = find(auth, n => ts.isVariableDeclaration(n) && n.name.getText(auth) === 'fetchSignedInUser').initializer.getText(auth);
const login = find(auth, n => ts.isVariableDeclaration(n) && n.name.getText(auth) === 'login').initializer.getText(auth);
const branch = find(edge, n => ts.isIfStatement(n) && n.expression.getText(edge) === 'body.action === "restore_archived_account"').thenStatement.getText(edge);
const execute = (code, globals) => runInNewContext(ts.transpile(code), globals);

test('verified restoration targets only the caller and preserves roles and scope', async () => {
  const calls = []; let update;
  const chain = {
    select: () => chain,
    eq: (key, value) => { calls.push([key, value]); return chain; },
    maybeSingle: async () => ({ data: { id: 'caller', is_active: false, portal_access_scope: 'trial_voucher' }, error: null }),
    update: value => { update = value; return chain; },
    then: resolve => resolve({ data: [{ id: 'caller' }], error: null }),
  };
  const result = await execute(`(async () => ${branch})()`, {
    body: { userId: 'someone-else', email: 'other@example.test' }, callerUser: { id: 'caller' },
    adminClient: { from: name => { assert.equal(name, 'users'); return chain; } },
    jsonResponse: (data, status = 200) => ({ data, status }),
  });
  assert.equal(result.status, 200);
  assert.equal(result.data.restored, true);
  assert.deepEqual(Object.keys(update).sort(), ['is_active', 'updated_at']);
  assert.equal(update.is_active, true);
  assert.deepEqual(calls.filter(([key]) => key === 'id'), [['id', 'caller'], ['id', 'caller']]);
});

for (const profile of [null, { is_active: false, portal_access_scope: 'guest_placeholder' }, { is_active: true, portal_access_scope: 'full' }]) {
  test(`restoration avoids writes for ${profile?.portal_access_scope || 'missing'} / ${profile?.is_active}`, async () => {
    const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: profile }), update: () => { throw Error('Unexpected write'); } };
    const result = await execute(`(async () => ${branch})()`, { callerUser: { id: 'caller' }, adminClient: { from: () => chain }, jsonResponse: (data, status = 200) => ({ data, status }) });
    assert.equal(result.status, profile?.is_active === true ? 200 : 403);
  });
}

test('archived login refetches persisted state after restoration', async () => {
  let fetches = 0; let restores = 0;
  const result = await execute(`(${helper})('caller')`, {
    fetchUserWithRetry: async id => ({ id, is_active: ++fetches > 1, role: 'student' }),
    supabase: { functions: { invoke: async (name, request) => { assert.equal(name, 'invite-user'); assert.equal(request.body.action, 'restore_archived_account'); restores++; return {}; } } },
  });
  assert.equal(result.is_active, true); assert.equal(fetches, 2); assert.equal(restores, 1);
});

test('failed credentials never attempt restoration', async () => {
  const inProgress = { current: false };
  const result = await execute(`(${login})('member@example.test','incorrect')`, {
    passwordLoginInProgress: inProgress, setIsLoading() {}, loginConnectionMessage: () => null,
    supabase: { auth: { signInWithPassword: async () => ({ error: { message: 'Invalid credentials' } }) } },
    fetchSignedInUser: () => { throw Error('Restoration attempted without authentication'); }, console: { error() {} },
  });
  assert.equal(result.success, false); assert.equal(inProgress.current, false);
});

test('successful login waits for restoration before exposing the profile', async () => {
  const inProgress = { current: false }; let exposed;
  const result = await execute(`(${login})('member@example.test','correct')`, {
    passwordLoginInProgress: inProgress, setIsLoading() {}, loginConnectionMessage: () => null,
    supabase: { auth: { signInWithPassword: async () => ({ data: { user: { id: 'caller' } } }) } },
    fetchSignedInUser: async () => { assert.equal(inProgress.current, true); return { id: 'caller', is_active: true }; },
    mapUserData: data => data, setUser: data => { exposed = data; }, console,
  });
  assert.equal(result.success, true); assert.equal(exposed.is_active, true); assert.equal(inProgress.current, false);
});

test('restoration failure signs out and never exposes archived profile', async () => {
  let signedOut = false;
  const result = await execute(`(${login})('member@example.test','correct')`, {
    passwordLoginInProgress: { current: false }, setIsLoading() {}, loginConnectionMessage: () => null,
    supabase: { auth: { signInWithPassword: async () => ({ data: { user: { id: 'caller' } } }), signOut: async () => { signedOut = true; } } },
    fetchSignedInUser: async () => { throw Error('Restore failed'); }, setUser: () => { throw Error('Archived profile exposed'); }, console: { error() {} },
  });
  assert.equal(result.success, false); assert.equal(signedOut, true);
});

test('auth listener yields to password login and restoration endpoint follows authentication', () => {
  const signInBranch = find(auth, n => ts.isIfStatement(n) && n.expression.getText(auth) === "event === 'SIGNED_IN' && session?.user");
  assert.match(signInBranch.thenStatement.getText(auth), /if \(passwordLoginInProgress.current\) return;/);
  assert.ok(edge.text.indexOf('callerClient.auth.getUser()') < edge.text.indexOf('body.action === "restore_archived_account"'));
});
