import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSettingsDeepLink, xeroAccountingReviewLink } from './settingsDeepLink.ts';

test('opens the exact Xero mapping for the invoice rate', () => {
  assert.equal(xeroAccountingReviewLink('flight', 'ga-rate'),
    '/settings?tab=integrations&accountingReview=flight%3Aga-rate#xero-accounting-review');
  assert.equal(xeroAccountingReviewLink('ground', 'prepaid'),
    '/settings?tab=integrations&accountingReview=ground%3Aprepaid#xero-accounting-review');
  assert.equal(xeroAccountingReviewLink('ground'), '/settings?tab=integrations#xero-accounting-review');
});

test('opens the requested settings section and named field group', () => {
  assert.deepEqual(
    parseSettingsDeepLink(
      '?tab=account-info&accountTab=info&focus=aviation-credentials',
      '#account-aviation-credentials',
    ),
    {
      sectionId: 'account-info',
      focus: 'aviation-credentials',
      focusElementId: 'account-aviation-credentials',
      focusLabel: 'Aviation Credentials',
    },
  );
});

test('derives Update My Info from a valid focus when tab is omitted', () => {
  assert.deepEqual(
    parseSettingsDeepLink('?focus=contact-details'),
    {
      sectionId: 'account-info',
      focus: 'contact-details',
      focusElementId: 'account-contact-details',
      focusLabel: 'Contact Details',
    },
  );
});

test('links directly to the profile photo control', () => {
  assert.deepEqual(
    parseSettingsDeepLink(
      '?tab=account-info&accountTab=info&focus=profile-photo',
      '#account-profile-photo',
    ),
    {
      sectionId: 'account-info',
      focus: 'profile-photo',
      focusElementId: 'account-profile-photo',
      focusLabel: 'Profile Photo',
    },
  );
});

test('uses the hash target as a fallback for older links', () => {
  assert.deepEqual(
    parseSettingsDeepLink('', '#account-emergency-contact'),
    {
      sectionId: 'account-info',
      focus: 'emergency-contact',
      focusElementId: 'account-emergency-contact',
      focusLabel: 'Emergency Contact',
    },
  );
});

test('ignores unknown focus values without inventing a destination', () => {
  assert.deepEqual(
    parseSettingsDeepLink('?tab=account-security&focus=unknown'),
    {
      sectionId: 'account-security',
      focus: null,
      focusElementId: null,
      focusLabel: null,
    },
  );
});
