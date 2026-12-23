import { assertEquals, assertThrows } from 'jsr:@std/assert@1';
import { dashboardDateRange, summariseDashboardInvoices } from './financialDashboardRead.ts';

Deno.test('financial dashboard uses bounded Bendigo service dates', () => {
  assertEquals(dashboardDateRange({ from: '2026-11-01', to: '2026-11-30' }), { from: '2026-11-01', to: '2026-11-30' });
  for (const body of [{ from: '2026-11-31', to: '2026-12-01' }, { from: '2026-05-01', to: '2026-04-30' }, { from: '2025-01-01', to: '2026-12-31' }]) {
    assertThrows(() => dashboardDateRange(body));
  }
});

Deno.test('settlement summary counts payer invoices once, excludes review totals and preserves unknown balances', () => {
  const snapshot = summariseDashboardInvoices([
    { kind: 'flight', state: 'paid', total_cents: 41000, due_cents: 0, checked_at: '2026-12-22T00:00:00Z' },
    { kind: 'shared', state: 'paid', total_cents: 12000, due_cents: 0, checked_at: '2026-12-23T00:00:00Z' },
    { kind: 'shared', state: 'outstanding', total_cents: 12000, due_cents: 2000, checked_at: null },
    { kind: 'ground', state: 'outstanding', total_cents: 14000, due_cents: null, checked_at: null },
    { kind: 'flight', state: 'attention', total_cents: 30000, due_cents: 30000, checked_at: null },
  ]);
  assertEquals(snapshot.settledCents, 53000);
  assertEquals(snapshot.dueCents, 2000);
  assertEquals(snapshot.dueUnconfirmed, 1);
  assertEquals(snapshot.byKind.shared, { count: 2, paid: 1, outstanding: 1, attention: 0 });
  assertEquals(snapshot.byKind.flight.attention, 1);
  assertEquals(snapshot.lastChecked, '2026-12-23T00:00:00Z');
});
