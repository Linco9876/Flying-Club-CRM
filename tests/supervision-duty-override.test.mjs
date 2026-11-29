import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const utility = ts.transpileModule(readFileSync('src/utils/supervisionDutyOverride.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const exports = {};
runInNewContext(utility, { exports });
const { getSupervisionDutyBlock } = exports;
const source = ts.createSourceFile('hook.ts', readFileSync('src/hooks/useManualBookingSupervision.ts', 'utf8'), ts.ScriptTarget.Latest, true);
let assign;
function visit(node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'assignBooking') assign = node.initializer.getText(source);
  ts.forEachChild(node, visit);
}
visit(source);
const warning = { message: 'Forecast duty is 11 hours, above 10 hours.', details: JSON.stringify({ code: 'SUPERVISION_BLOCKED', canOverrideDuty: true, reasons: ['Forecast duty is 11 hours, above 10 hours.'] }) };

function setup({ responseError = warning, reason = 'Reviewed duty plan', isCfi = true, retryError = null } = {}) {
  const calls = [], prompts = [], refreshes = [];
  const fn = runInNewContext(ts.transpile(`(${assign})`), {
    useCallback: fn => fn, user: { id: 'cfi' }, isCfi,
    assigningBookingIdRef: { current: null }, setAssigningBookingId: () => {},
    supabase: { rpc: async (name, args) => {
      calls.push({ name, args });
      return { data: { supervisingInstructorId: 'supervisor' }, error: calls.length === 1 ? responseError : retryError };
    } },
    getSupervisionDutyBlock,
    requestDutyOverride: async (...args) => { prompts.push(args); return reason; },
    getSupabaseFunctionErrorMessage: async error => error.message,
    requestBookingCalendarRefresh: event => refreshes.push(event),
  });
  return { fn, calls, prompts, refreshes };
}

test('a duty block is shown before a reasoned retry; refresh only after success', async () => {
  const t = setup();
  await t.fn({ id: 'booking' }, 'supervisor');
  assert.equal(t.calls.length, 2);
  assert.equal(t.prompts.length, 1);
  assert.equal(t.prompts[0][2][0], 'Forecast duty is 11 hours, above 10 hours.');
  assert.equal(t.calls[1].args.p_duty_override_reason, 'Reviewed duty plan');
  assert.equal(t.refreshes.length, 1);
});
test('cancelling does not retry or refresh the booking', async () => {
  const t = setup({ reason: null });
  await assert.rejects(t.fn({ id: 'booking' }, 'supervisor'), /cancelled/);
  assert.equal(t.calls.length, 1);
  assert.equal(t.refreshes.length, 0);
});
test('qualification/capacity failures never offer a duty override', async () => {
  const error = { message: 'Qualification expired.', details: JSON.stringify({ code: 'SUPERVISION_BLOCKED', canOverrideDuty: false, reasons: ['Qualification expired.'] }) };
  const t = setup({ responseError: error });
  await assert.rejects(t.fn({ id: 'booking' }, 'supervisor'), /Qualification expired/);
  assert.equal(t.prompts.length, 0);
  assert.equal(t.calls.length, 1);
});
test('ordinary assignment succeeds without prompting', async () => {
  const t = setup({ responseError: null });
  await t.fn({ id: 'booking' }, 'supervisor');
  assert.equal(t.calls.length, 1);
  assert.equal(t.prompts.length, 0);
});
test('non-CFI cannot submit an override allocation', async () => {
  const t = setup({ isCfi: false });
  await assert.rejects(t.fn({ id: 'booking' }, 'supervisor'), /CFI/);
  assert.equal(t.calls.length, 0);
});
test('a changed server condition on retry is surfaced without a success refresh', async () => {
  const t = setup({ retryError: { message: 'Concurrent-supervision capacity is exceeded.' } });
  await assert.rejects(t.fn({ id: 'booking' }, 'supervisor'), /capacity/);
  assert.equal(t.refreshes.length, 0);
});
test('malformed and unrelated errors cannot offer an override', () => {
  for (const error of [null, {}, { details: 'invalid JSON' }, { details: '{"reasons":[]}' }]) {
    assert.equal(getSupervisionDutyBlock(error), null);
  }
});
