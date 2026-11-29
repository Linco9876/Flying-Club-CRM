import { assertEquals, assertRejects } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { assertBillingActionsEnabled, readOnlyXeroActions } from './billingActions.ts';
const client = (value: unknown, error: unknown = null) => ({from: () => ({select: () => ({eq: () => ({single: async () => ({data: value === undefined ? null : {billing_actions_enabled: value}, error})})})})});
Deno.test('financial writes fail closed unless explicitly enabled', async () => {
  for (const value of [false, null, undefined, 'true', 1]) await assertRejects(() => assertBillingActionsEnabled(client(value)), Error, 'Read-only setup');
  await assertRejects(() => assertBillingActionsEnabled(client(true, new Error('Database unavailable'))), Error, 'Database unavailable');
  await assertBillingActionsEnabled(client(true));
});
Deno.test('read-only Xero allows existing-contact setup but no financial mutations', () => {
  for (const action of ['list-contacts','search-contacts','link-contact','list-accounts','list-items','inventory-current-tenant']) assertEquals(readOnlyXeroActions.has(action), true);
  for (const action of ['sync-member-contact','sync-flight-invoice','apply-flight-payments','pay-member-renewal','issue-membership-renewals','recover-credit-allocation','match-transaction-credit','process-next','sync-transaction','cleanup-legacy-test-artefacts']) assertEquals(readOnlyXeroActions.has(action), false);
});
