import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyAircraftTracking } from './xeroAircraftTracking.ts';
const saved = { xeroTrackingCategoryId: 'category', xeroTrackingCategoryName: 'Aircraft', xeroTrackingOptionId: 'option', xeroTrackingOptionName: 'VH-BIU' };
const categories = [{trackingCategoryId: 'category', name: 'Aircraft', status: 'ACTIVE', options: [{trackingOptionId: 'option', name: 'VH-BIU', status: 'ACTIVE'}]}];
test('same names cannot verify stale category or option IDs', () => {
  assert.equal(verifyAircraftTracking({...saved, xeroTrackingCategoryId:'old-category'}, true, categories).status, 'mismatch');
  assert.equal(verifyAircraftTracking({...saved, xeroTrackingOptionId:'old-option'}, true, categories).status, 'mismatch');
});
test('valid IDs survive renamed Xero labels', () => {
  assert.equal(verifyAircraftTracking({...saved, xeroTrackingCategoryName:'Old category',xeroTrackingOptionName:'Old option'}, true, categories).status, 'verified');
});
test('archived categories and options cannot be verified', () => {
  assert.equal(verifyAircraftTracking(saved, true, [{...categories[0],status:'ARCHIVED'}]).status, 'mismatch');
  assert.equal(verifyAircraftTracking(saved, true, [{...categories[0],options:[{...categories[0].options[0],status:'ARCHIVED'}]}]).status, 'mismatch');
});
test('unavailable live data and missing IDs remain unverified', () => {
  assert.equal(verifyAircraftTracking(saved, false, categories).status, 'not-connected');
  assert.equal(verifyAircraftTracking(saved, true, []).status, 'saved-only');
  assert.equal(verifyAircraftTracking({...saved,xeroTrackingOptionId:''}, true, categories).status, 'saved-only');
  assert.equal(verifyAircraftTracking(saved, true, [{...categories[0],options:[]}]).status, 'mismatch');
});
