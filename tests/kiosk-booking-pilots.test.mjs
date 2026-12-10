import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const existingBookingId = '00000000-0000-4000-8000-000000000001';
const archivedMember = { id: 'archived', name: 'Sample Student', is_active: false };
const frontend = ts.createSourceFile('BookingForm.tsx', readFileSync(
  new URL('../src/components/Bookings/BookingForm.tsx', import.meta.url), 'utf8',
), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

let loadKioskPilots;
let selectablePilots;
function readFrontend(node) {
  if (ts.isCallExpression(node) && node.expression.getText(frontend) === 'React.useEffect'
    && node.arguments[0]?.getText(frontend).includes('const loadKioskPilots')) {
    loadKioskPilots = node.arguments[0].getText(frontend);
  }
  if (ts.isVariableDeclaration(node) && node.name.getText(frontend) === 'selectablePilots') {
    selectablePilots = node.initializer.getText(frontend);
  }
  ts.forEachChild(node, readFrontend);
}
readFrontend(frontend);
assert.ok(loadKioskPilots && selectablePilots);

for (const isEdit of [false, true]) {
  test(`kiosk ${isEdit ? 'edit includes the booking ID' : 'create requests active pilot options'}`, async () => {
    let members = [];
    let error = null;
    let loading = false;
    const calls = [];
    runInNewContext(ts.transpile(`(${loadKioskPilots})()`), {
      isOpen: true,
      isKioskMode: true,
      existingBookingId: isEdit ? existingBookingId : undefined,
      localStorage: { getItem: () => 'grant' },
      setKioskPilots: value => { members = value; },
      setKioskPilotsLoading: value => { loading = value; },
      setKioskPilotsError: value => { error = value; },
      supabase: { functions: { invoke: async (name, input) => {
        calls.push([name, input.body.action, input.body.sessionGrant, input.body.bookingId]);
        return { data: { members: [{ id: 'active', name: 'Sample Student', isActive: true }] } };
      } } },
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, [['kiosk-access', 'booking-members', 'grant', isEdit ? existingBookingId : undefined]]);
    assert.equal(members.length, 1);
    assert.equal(error, null);
    assert.equal(loading, false);
  });
}

const backend = ts.createSourceFile('index.ts', readFileSync(
  new URL('../supabase/functions/kiosk-access/index.ts', import.meta.url), 'utf8',
), ts.ScriptTarget.Latest, true);
let bookingMembersBranch;
function readBackend(node) {
  if (ts.isIfStatement(node) && node.expression.getText(backend).includes('action === "validate-session"')) {
    bookingMembersBranch = node.thenStatement.getText(backend);
  }
  ts.forEachChild(node, readBackend);
}
readBackend(backend);
assert.ok(bookingMembersBranch);

async function directory({ grant = 'valid', owner = 'owner', session = true, token = true, admin = true,
  count = 2, bookingId, bookingExists = true } = {}) {
  const queries = [];
  const allMembers = [archivedMember, ...Array.from({ length: count }, (_, index) => ({
    id: `active-${index}`, name: index === 0 ? archivedMember.name : `Member ${index}`, is_active: true,
  }))];
  const records = {
    kiosk_access_sessions: session ? { id: 'session', auth_user_id: owner, access_token_id: 'token' } : null,
    kiosk_access_tokens: token ? { id: 'token' } : null,
    bookings: bookingExists ? { student_id: archivedMember.id } : null,
  };
  const adminClient = { from(table) {
    const query = { table, columns: '', filters: [] };
    queries.push(query);
    const builder = {
      select(columns) { query.columns = columns; return builder; },
      eq(...args) { query.filters.push(args); return builder; },
      is(...args) { query.filters.push(args); return builder; },
      gt(...args) { query.filters.push(args); return builder; },
      or(...args) { query.filters.push(args); return builder; },
      order() { return builder; },
      async range(start, end) {
        const visible = allMembers.filter(member => member.is_active || query.filters.some(
          ([filter]) => filter === `is_active.eq.true,id.eq.${member.id}`,
        ));
        return { data: visible.slice(start, end + 1) };
      },
      async maybeSingle() { return { data: records[table] }; },
    };
    return builder;
  } };
  const result = await runInNewContext(ts.transpile(`(async () => ${bookingMembersBranch})()`), {
    action: 'booking-members', body: { sessionGrant: grant, bookingId }, clean: value => value || '',
    isKioskSessionGrant: value => value === 'valid', requireCaller: async () => ({ id: 'owner' }),
    sha256Hex: async () => 'hashed', activeAdminIdentity: async () => admin ? { id: 'owner' } : null,
    adminClient, req: {}, supabaseUrl: 'url', anonKey: 'key', json: (_req, body, status = 200) => ({ body, status }),
  });
  return { result, queries };
}

test('new kiosk bookings show the active member and omit the archived member with the same name', async () => {
  const { result, queries } = await directory({ count: 501 });
  assert.equal(result.status, 200);
  assert.equal(result.body.members.length, 501);
  const withSameName = result.body.members.filter(member => member.name === archivedMember.name);
  assert.equal(withSameName.length, 1);
  assert.equal(withSameName[0].id, 'active-0');
  assert.ok(result.body.members.every(member => Object.keys(member).sort().join(',') === 'id,isActive,name'));
  const pages = queries.filter(query => query.table === 'users');
  assert.equal(pages.length, 2);
  assert.ok(pages.every(query => query.columns === 'id,name,is_active'));
  assert.ok(pages.every(query => query.filters.some(([key, value]) => key === 'is_active' && value === true)));
  assert.ok(pages.every(query => query.filters.some(([filter]) => filter.includes('guest_placeholder'))));
  assert.ok(!queries.some(query => query.table === 'bookings'));
});

test('editing includes only the archived pilot linked to the requested booking', async () => {
  const { result, queries } = await directory({ bookingId: existingBookingId });
  assert.equal(result.status, 200);
  assert.equal(result.body.members.filter(member => !member.isActive).map(member => member.id).join(','), archivedMember.id);
  const bookingQuery = queries.find(query => query.table === 'bookings');
  assert.equal(bookingQuery.columns, 'student_id');
  assert.deepEqual(bookingQuery.filters, [['id', existingBookingId]]);
  const missing = await directory({ bookingId: existingBookingId, bookingExists: false });
  assert.ok(missing.result.body.members.every(member => member.isActive));
  assert.equal((await directory({ bookingId: 'invalid' })).result.status, 400);
});

test('invalid, expired, revoked and mismatched kiosk sessions cannot list members', async () => {
  for (const options of [{ grant: 'bad' }, { session: false }, { token: false }, { owner: 'another-user' }, { admin: false }]) {
    const { result, queries } = await directory({ ...options, bookingId: existingBookingId });
    assert.ok([401, 403].includes(result.status));
    assert.ok(!queries.some(query => ['users', 'bookings'].includes(query.table)));
  }
});

test('the booking picker keeps distinct active accounts and only the original archived pilot in edits', () => {
  const pilotOptions = Array.from({ length: 25 }, (_, index) => ({
    id: String(index), name: 'Same display name', isActive: ![19, 20].includes(index),
  }));
  const evaluate = existingBookingMemberId => runInNewContext(ts.transpile(`(${selectablePilots})`), {
    pilotOptions, existingBookingMemberId,
  });
  assert.equal(evaluate(undefined).length, 23);
  const edited = evaluate('20');
  assert.equal(edited.length, 24);
  assert.ok(edited.some(member => member.id === '20'));
  assert.ok(!edited.some(member => member.id === '19'));
});
