import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { portalMessage } from './portalMessage.ts';

const fallback = 'Please contact the club.';

test('portal errors keep the action and remove provider and deployment instructions', () => {
  for (const reason of [
    'Set STRIPE_SECRET_KEY before deploying.',
    'Check the restricted key in Stripe Workbench.',
    'Configure a webhook signing secret in Supabase.',
    'Edge Function returned a non-2xx status code',
    'permission denied for table accounts',
    'Could not find the function in the schema cache',
    null, {}, '  ',
  ]) assert.equal(portalMessage(reason, fallback), fallback);
});

test('preserves a support reference without the provider implementation details', () => {
  const reference = 'Reference: 00000000-0000-0000-0000-000000000001';
  assert.equal(portalMessage('Invalid client secret. ' + reference, fallback), fallback + ' ' + reference);
});

test('keeps guidance members and staff need', () => {
  for (const action of [
    'Choose a payment method.',
    'Your authenticator setup key is no longer valid.',
    'Sign in again to confirm this action.',
    'Invoice INV-1234 is already paid.',
    'Review the PAYG income account in Integrations.',
    'Invalid login credentials',
  ]) assert.equal(portalMessage(action, fallback), action);
});

test('a lost connection does not imply it is safe to repeat a payment', () => {
  assert.match(portalMessage('Failed to send a request to the Edge Function', fallback), /refresh before trying again/);
});

test('preserves a successful payment when an email service is unavailable', () => {
  const message = portalMessage('Payment succeeded, but voucher email cannot be retried because the internal email secret is not configured', fallback);
  assert.match(message, /Payment received.*Do not pay again/);
  assert.doesNotMatch(message, /secret/);
});
