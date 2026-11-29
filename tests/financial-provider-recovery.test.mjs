import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

function load(path) {
  const exports = {};
  runInNewContext(ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText,
    { exports, fetch, AbortController, setTimeout, clearTimeout });
  return exports;
}
const { fetchFinancialProviderStatus } = load('src/lib/financialProviderStatus.ts');
const { disabledFinancialProviderCapabilities: disabled } = load('src/types/financialProviders.ts');
const ok = () => ({ ok: true, json: async () => disabled });

test('a temporary 503 recovers and disconnected providers are valid, not a payment failure', async () => {
  const calls = [], delays = [];
  const result = await fetchFinancialProviderStatus('https://example.test', 'public-key', async (url, options) => {
    calls.push({ url, options });
    return calls.length === 1 ? { ok: false, status: 503 } : ok();
  }, async delay => { delays.push(delay); });
  assert.equal(result.financeEnabled, false);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.headers.Authorization, undefined, 'Public status must not depend on a stale user token');
  assert.equal(calls[0].options.headers.apikey, 'public-key');
  assert.equal(calls[0].options.cache, 'no-store');
  assert.deepEqual(delays, [500]);
});
test('a network failure and an invalid response are retried', async () => {
  let count = 0;
  const result = await fetchFinancialProviderStatus('https://example.test', 'key', async () => {
    count++;
    if (count === 1) throw Error('Failed to fetch');
    if (count === 2) return { ok: true, json: async () => ({}) };
    return ok();
  }, async () => {});
  assert.equal(count, 3);
  assert.equal(result.mode, 'disabled');
});
test('persistent failure stays an error rather than pretending finance is disabled', async () => {
  let count = 0;
  await assert.rejects(fetchFinancialProviderStatus('https://example.test', 'key', async () => {
    count++;
    return { ok: false, status: 503 };
  }, async () => {}), /503/);
  assert.equal(count, 3);
});

const source = ts.createSourceFile('provider.tsx', readFileSync('src/context/FinancialProviderContext.tsx', 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let refreshSource;
function visit(node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'refresh') refreshSource = node.initializer.getText(source);
  ts.forEachChild(node, visit);
}
visit(source);
test('manual retry clears the sticky error and simultaneous retries share a request', async () => {
  let attempts = 0, release;
  const state = {};
  const refresh = runInNewContext(ts.transpile(`(${refreshSource})`), {
    useCallback: fn => fn, inFlight: { current: null },
    publicSupabaseUrl: 'url', publicSupabaseKey: 'key', disabledFinancialProviderCapabilities: disabled,
    setLoading: value => state.loading = value, setCapabilities: value => state.capabilities = value,
    setError: value => state.error = value, console: { warn() {} },
    fetchFinancialProviderStatus: async () => {
      attempts++;
      if (attempts === 1) throw Error('Temporary outage');
      await new Promise(resolve => release = resolve);
      return disabled;
    },
  });
  await refresh();
  assert.ok(state.error);
  const retry = refresh();
  const duplicate = refresh();
  assert.equal(retry, duplicate);
  assert.equal(state.loading, true);
  release();
  await retry;
  assert.equal(state.error, null);
  assert.equal(state.loading, false);
  assert.equal(attempts, 2);
});

test('all three operational forms expose retry and retain the unknown-status save guard', () => {
  for (const file of ['BookingForm', 'FlightLogModal', 'GroundSessionLogModal']) {
    const code = readFileSync(`src/components/Bookings/${file}.tsx`, 'utf8');
    assert.match(code, /<FinancialStatusRetry \/>/);
    assert.match(code, /if \(financialProvidersError\)/);
  }
});
