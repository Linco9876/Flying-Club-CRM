import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { readXeroFlightCreditNotes } from './xeroFlightCreditNotes.ts';

const contactId = '11111111-1111-1111-1111-111111111111';
const noteId = '22222222-2222-2222-2222-222222222222';
const note = { CreditNoteID: noteId, Contact: { ContactID: contactId }, Type: 'ACCRECCREDIT',
  Status: 'AUTHORISED', CurrencyCode: 'AUD', RemainingCredit: 137.65 };

Deno.test('credit note reads use the contact filter and ignore supplier, closed and other-contact notes', async () => {
  const credits = await readXeroFlightCreditNotes(path => {
    const url = new URL(path, 'https://example.test/');
    assertEquals(url.pathname, '/CreditNotes');
    assertEquals(url.searchParams.get('where'), `Contact.ContactID==Guid("${contactId}")`);
    return Promise.resolve({ CreditNotes: [
      note,
      { ...note, Type: 'ACCPAYCREDIT' },
      { ...note, Contact: { ContactID: noteId } },
      ...['DRAFT', 'SUBMITTED', 'PAID', 'VOIDED', 'DELETED'].map(Status => ({ ...note, Status })),
      { ...note, RemainingCredit: 0 },
    ] });
  }, contactId);
  assertEquals(credits, [{ id: noteId, kind: 'credit_note', amount: 137.65 }]);
});

Deno.test('credit note reads fail closed on malformed balances and incomplete responses', async () => {
  for (const CreditNotes of [
    undefined,
    [{ ...note, CurrencyCode: 'NZD' }],
    [{ ...note, CurrencyCode: undefined }],
    [{ ...note, RemainingCredit: undefined }],
    [{ ...note, CreditNoteID: '' }],
    [note, note],
  ]) {
    await assertRejects(() => readXeroFlightCreditNotes(() => Promise.resolve({ CreditNotes }), contactId));
  }
});

Deno.test('credit note reads include every page of the authorised customer balance', async () => {
  const closed = { ...note, Status: 'PAID' };
  const paths: string[] = [];
  const credits = await readXeroFlightCreditNotes(path => {
    paths.push(path);
    return Promise.resolve({ CreditNotes: paths.length === 1 ? Array(100).fill(closed) : [note] });
  }, contactId);
  assertEquals(paths.length, 2);
  assertEquals(new URL(paths[1], 'https://example.test/').searchParams.get('page'), '2');
  assertEquals(credits, [{ id: noteId, kind: 'credit_note', amount: 137.65 }]);
});
