import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = ts.createSourceFile('MfaSecurity.tsx', readFileSync(new URL('../src/components/Auth/MfaSecurity.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function callback(name) {
  let result;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === name) result = node.initializer.getText(source);
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(result);
  return result;
}

for (const name of ['confirm', 'submitChallenge']) {
  for (const failure of [null, 'verify', 'refresh']) {
    test(`${name}: refresh roles before portal access (${failure || 'success'})`, async () => {
      const events = [];
      let release;
      const refreshed = new Promise(resolve => { release = resolve; });
      const fn = runInNewContext(ts.transpile(`(${callback(name)})`), {
        enrollment: { id: 'factor' }, factorId: 'factor', code: '123456',
        verifyFactor: async () => { events.push('verify'); if (failure === 'verify') throw Error('Invalid code'); },
        refreshUser: async () => { events.push('refresh'); await refreshed; if (failure === 'refresh') throw Error('Offline'); },
        setBusy: () => {}, setEnrollment: () => {}, setCode: () => {}, setShowLargeQr: () => {},
        onVerified: () => events.push('ready'), setState: state => events.push(state),
        toast: { success: () => {}, error: () => events.push('error') },
      });
      const pending = fn();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(events.includes('ready'), false, 'Must wait for refreshed roles');
      release();
      await pending;
      assert.deepEqual(events, failure === 'verify' ? ['verify', 'error'] : failure === 'refresh' ? ['verify', 'refresh', 'error'] : ['verify', 'refresh', 'ready']);
    });
  }
}
