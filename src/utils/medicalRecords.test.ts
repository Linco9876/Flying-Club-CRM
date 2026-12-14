import assert from "node:assert/strict";
import test from "node:test";
import {
  assessMemberMedicals,
  medicalRecordCurrency,
  medicalEntryRequirements,
  medicalOperationForAircraft,
  type MedicalRecord,
} from "./medicalRecords.ts";
const record = (overrides: Partial<MedicalRecord> = {}): MedicalRecord => ({
  id: "record",
  user_id: "member",
  type_id: "casa-class-2",
  medical_type: "CASA Class 2",
  issued_on: "2025-01-01",
  expires_on: "2028-01-01",
  review_due_on: null,
  validity_mode: "expiry_date",
  valid_until_age: null,
  accepted_operations: ["casa_private", "raaus_pilot", "raaus_instructor"],
  status: "verified",
  restrictions: null,
  document_id: null,
  verified_at: null,
  verified_by: null,
  legacy_snapshot: null,
  created_at: "2025-01-01",
  updated_at: "2025-01-01",
  ...overrides,
});
const dob = new Date(2000, 0, 1);
const at = new Date(2026, 8, 10);
const declaration = record({
  id: "declaration",
  type_id: "raaus-medical-declaration",
  medical_type: "RAAus Medical Declaration",
  expires_on: null,
  review_due_on: "2027-01-01",
  validity_mode: "until_age",
  valid_until_age: 75,
  accepted_operations: ["raaus_pilot"],
});
test("expired CASA records do not block an applicable current RAAus declaration", () => {
  const records = [
    record({ expires_on: "2025-12-31" }),
    record({
      id: "class1",
      medical_type: "CASA Class 1",
      expires_on: "2025-12-31",
    }),
    declaration,
  ];
  const result = assessMemberMedicals({
    records,
    operation: "raaus_pilot",
    dateOfBirth: dob,
    at,
  });
  assert.equal(result.state, "current");
  assert.equal(result.record?.id, "declaration");
  assert.equal(
    assessMemberMedicals({
      records,
      operation: "casa_private",
      dateOfBirth: dob,
      at,
    }).state,
    "expired",
  );
});
test("pilot declaration cannot clear instructor or Class 1 operations", () => {
  for (const operation of ["raaus_instructor", "casa_class1"] as const)
    assert.equal(
      assessMemberMedicals({
        records: [declaration],
        operation,
        dateOfBirth: dob,
        at,
      }).state,
      "missing_type",
    );
});
test("age-based expiry ignores old review dates and certificate expiry remains inclusive", () => {
  assert.equal(
    medicalRecordCurrency(declaration, dob, new Date(2027, 0, 1)).state,
    "current",
  );
  assert.equal(
    medicalRecordCurrency(declaration, dob, new Date(2027, 0, 2)).state,
    "current",
  );
  assert.equal(
    medicalRecordCurrency(record({ expires_on: "2026-09-10" }), dob, at).state,
    "expiring",
  );
});
test("age boundary needs evidence, missing DOB is flagged and issue dates are not used", () => {
  assert.equal(
    medicalRecordCurrency(
      { ...declaration, review_due_on: null },
      dob,
      new Date(2075, 0, 1),
    ).state,
    "missing_document",
  );
  assert.equal(
    medicalRecordCurrency(declaration, undefined, at).state,
    "missing_date_of_birth",
  );
  assert.equal(
    medicalRecordCurrency(record({ issued_on: "2027-01-01" }), dob, at).label,
    "Current",
  );
});
test("pending, withdrawn and superseded records are excluded", () => {
  for (const status of ["pending", "withdrawn", "superseded"] as const)
    assert.equal(
      assessMemberMedicals({
        records: [record({ status })],
        operation: "casa_private",
        at,
      }).state,
      "missing_type",
    );
});
test("suspended medical requires review even with a valid alternative", () => {
  const result = assessMemberMedicals({
    records: [record(), record({ id: "hold", status: "suspended" })],
    operation: "casa_private",
    at,
  });
  assert.equal(result.state, "expired");
  assert.equal(result.needsReview, true);
});
test("imported declaration retains known age rule without inventing issue or review dates", () => {
  assert.equal(
    assessMemberMedicals({
      records: [
        {
          ...declaration,
          status: "legacy",
          issued_on: null,
          review_due_on: null,
        },
      ],
      operation: "raaus_pilot",
      dateOfBirth: dob,
      at,
    }).state,
    "current",
  );
});
test("all-record summary chooses a valid alternative and explicit framework excludes others", () => {
  const records = [record({ expires_on: "2025-01-01" }), declaration];
  assert.equal(
    assessMemberMedicals({ records, dateOfBirth: dob, at }).record?.id,
    "declaration",
  );
  assert.equal(medicalOperationForAircraft("VH-ABC"), "casa_private");
  assert.equal(
    medicalOperationForAircraft("24-1234", true),
    "raaus_instructor",
  );
  assert.equal(medicalOperationForAircraft("N123AB"), undefined);
});

test("self-service active medicals count immediately without a verifier", () => {
  assert.equal(
    assessMemberMedicals({
      records: [record({ status: "active", issued_on: null })],
      operation: "casa_private",
      at,
    }).state,
    "current",
  );
});
test("age-limited medical remains valid after the birthday with evidence and an inclusive expiry", () => {
  const olderDob = new Date(1951, 8, 10);
  const evidence = {
    ...declaration,
    status: "active" as const,
    document_id: "document",
    expires_on: "2027-09-10",
  };
  assert.equal(medicalRecordCurrency(evidence, olderDob, at).state, "current");
  assert.equal(
    medicalRecordCurrency(evidence, olderDob, new Date(2027, 8, 10)).state,
    "expiring",
  );
  assert.equal(
    medicalRecordCurrency(evidence, olderDob, new Date(2027, 8, 11)).state,
    "expired",
  );
  assert.equal(
    medicalRecordCurrency({ ...evidence, document_id: null }, olderDob, at)
      .label,
    "Supporting document required",
  );
  assert.equal(
    medicalRecordCurrency({ ...evidence, expires_on: null }, olderDob, at)
      .state,
    "missing_expiry",
  );
});
test("an admin-confirmed age-limited medical without a file still expires", () => {
  const olderDob = new Date(1951, 8, 10);
  const confirmed = {
    ...declaration,
    status: "active" as const,
    document_id: null,
    admin_confirmed_without_document: true,
    expires_on: "2027-09-10",
  };
  assert.equal(medicalRecordCurrency(confirmed, olderDob, at).state, "current");
  assert.equal(medicalRecordCurrency(confirmed, olderDob, new Date(2027, 8, 11)).state, "expired");
  assert.equal(medicalRecordCurrency(confirmed, null, at).state, "missing_date_of_birth");
});
test("entry requirements change on the configured birthday, including leap-day birthdays", () => {
  const definition = { validityMode: "until_age" as const, validUntilAge: 75 };
  assert.deepEqual(medicalEntryRequirements(definition, dob, at), {
    automaticExpiry: "2075-01-01",
    documentRequired: false,
    missingDateOfBirth: false,
  });
  assert.equal(
    medicalEntryRequirements(definition, undefined, at).missingDateOfBirth,
    true,
  );
  const leapDob = new Date(1952, 1, 29);
  assert.equal(
    medicalEntryRequirements(definition, leapDob, new Date(2027, 1, 28))
      .automaticExpiry,
    "2027-03-01",
  );
  assert.equal(
    medicalEntryRequirements(definition, leapDob, new Date(2027, 2, 1))
      .documentRequired,
    true,
  );
});

test("certificate medicals require evidence regardless of age", () => {
  assert.equal(medicalEntryRequirements({ validityMode: "expiry_date", validUntilAge: null }, dob, at).documentRequired, true);
  assert.equal(medicalEntryRequirements(undefined, dob, at).documentRequired, true);
  assert.equal(medicalEntryRequirements({ validityMode: "until_age", validUntilAge: 75 }, undefined, at).documentRequired, true);
});

test('recognised legacy restricted medicals show the applicable pilot standard', () => {
  const rampc = record({ type_id: 'casa-rampc', medical_type: 'Recreational medical certificate', accepted_operations: [] });
  assert.equal(assessMemberMedicals({ records: [rampc], operation: 'raaus_pilot', dateOfBirth: dob, at }).record, rampc);
  assert.equal(assessMemberMedicals({ records: [rampc], operation: 'raaus_instructor', dateOfBirth: dob, at }).record, undefined);

  const class5 = record({ type_id: 'casa-class-5', accepted_operations: ['raaus_pilot', 'casa_private'] });
  assert.equal(assessMemberMedicals({ records: [class5], operation: 'casa_private', dateOfBirth: dob, at }).record, class5);
  assert.equal(assessMemberMedicals({ records: [class5], operation: 'raaus_pilot', dateOfBirth: dob, at }).record, undefined);
});
