import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

for (const [path, expected] of [['src/AuthenticatedPortal.tsx', 4], ['src/components/Bookings/BookingsList.tsx', 1]]) {
  test(`${path}: every visitor save path retains explicit consent and withdrawal`, () => {
    const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    let count = 0;
    const visit = node => {
      if (ts.isObjectLiteralExpression(node) && node.properties.some(property =>
        ts.isPropertyAssignment(property) && property.name.getText(source) === 'guestEmail'
        && property.initializer.getText(source).includes('bookingData.guestEmail'))) {
        count++;
        const consent = node.properties.find(property => ts.isPropertyAssignment(property) && property.name.getText(source) === 'guestReviewConsent');
        assert.ok(consent, 'Booking payload must include consent');
        for (const [isGuestBooking, guestReviewConsent, result] of [[true, true, true], [true, false, false], [true, undefined, false], [false, true, false]]) {
          assert.equal(runInNewContext(consent.initializer.getText(source), { bookingData: { isGuestBooking, guestReviewConsent } }), result);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    assert.equal(count, expected);
  });
}

test('consent cannot silently disappear through old-schema fallback', () => {
  const source = readFileSync('src/hooks/useBookings.ts', 'utf8');
  const optional = source.slice(source.indexOf('const OPTIONAL_BOOKING_COLUMNS'), source.indexOf('interface AddBookingOptions'));
  assert.equal(optional.includes('guest_review_consent'), false);
});
