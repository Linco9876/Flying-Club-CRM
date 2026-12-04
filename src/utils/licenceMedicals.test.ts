import assert from "node:assert/strict";
import test from "node:test";
import { assessLicence, defaultLicenceMedicalRule } from "./licenceMedicals.ts";
import type { MedicalRecord } from "./medicalRecords.ts";
const at = new Date(2026, 8, 10);
const dob = new Date(2000, 0, 1);
const licence = { id: "l", type: "RAAus Pilot Certificate", isActive: true };
const record = (overrides: Partial<MedicalRecord> = {}): MedicalRecord => ({
  id: "r",
  user_id: "u",
  type_id: "raaus-medical-declaration",
  medical_type: "RAAus Medical Declaration",
  issued_on: "2026-01-01",
  expires_on: null,
  review_due_on: "2028-01-01",
  validity_mode: "until_age",
  valid_until_age: 75,
  accepted_operations: [],
  status: "legacy",
  restrictions: null,
  document_id: null,
  verified_at: null,
  verified_by: null,
  legacy_snapshot: null,
  created_at: "2026-01-01",
  updated_at: "2026-01-01",
  ...overrides,
});
test("RAAus remains valid after CASA medical expiry; unrelated expired licences do not affect it", () => {
  const records = [
    record(),
    record({
      type_id: "casa-class-1",
      validity_mode: "expiry_date",
      expires_on: "2025-01-01",
    }),
  ];
  assert.equal(assessLicence(licence, records, dob, {}, at).valid, true);
  assert.equal(
    assessLicence(
      { ...licence, type: "CASA Commercial Pilot Licence (CPL)" },
      records,
      dob,
      {},
      at,
    ).valid,
    false,
  );
});
test("pending, suspended and untyped medicals cannot grant licence validity", () => {
  for (const override of [
    { status: "pending" as const },
    { status: "suspended" as const },
    { type_id: null },
  ])
    assert.equal(
      assessLicence(licence, [record(override)], dob, {}, at).valid,
      false,
    );
  assert.equal(
    assessLicence(
      licence,
      [record(), record({ status: "suspended" })],
      dob,
      {},
      at,
    ).valid,
    false,
  );
});

test("a CPL accepts a current Class 2 only for an eligible booking operation", () => {
  const cpl = { ...licence, type: "CASA Commercial Pilot Licence (CPL)" };
  const class2 = record({ type_id: "casa-class-2", validity_mode: "expiry_date", expires_on: "2027-01-01" });
  assert.equal(assessLicence(cpl, [class2], dob, {}, at).valid, false);
  assert.equal(assessLicence(cpl, [class2], dob, {}, at, at, false, true).valid, true);
  assert.equal(assessLicence(cpl, [class2], dob, {}, at, new Date(2027, 0, 2), false, true).valid, false);
  assert.equal(assessLicence({ ...cpl, isActive: false }, [class2], dob, {}, at, at, false, true).valid, false);
});
test("expiry and birthday apply through flight end; old review dates are ignored", () => {
  assert.equal(
    assessLicence(licence, [record()], undefined, {}, at).valid,
    false,
  );
  assert.equal(
    assessLicence(
      licence,
      [record({ review_due_on: "2026-09-10" })],
      dob,
      {},
      at,
      new Date(2026, 8, 11),
    ).valid,
    true,
  );
  assert.equal(
    assessLicence(
      licence,
      [record({ review_due_on: null })],
      dob,
      {},
      new Date(2074, 11, 31),
      new Date(2075, 0, 1),
    ).valid,
    false,
  );
  assert.equal(
    assessLicence(
      licence,
      [record({ review_due_on: "2026-09-10" })],
      dob,
      {},
      at,
    ).valid,
    true,
  );
});
test("licence verification, issue and expiry remain independent of medical currency", () => {
  for (const override of [
    { isActive: false },
    { verificationStatus: "pending" as const },
    { expiryDate: new Date(2026, 8, 9) },
    { dateObtained: new Date(2026, 8, 11) },
  ])
    assert.equal(
      assessLicence({ ...licence, ...override }, [record()], dob, {}, at).valid,
      false,
    );
});
test("instructor medical requirements are separate and licence configuration uses stable medical IDs", () => {
  assert.equal(
    assessLicence(licence, [record()], dob, {}, at, at, true).valid,
    false,
  );
  const rule = defaultLicenceMedicalRule(licence.type);
  const rules = { "renamed licence": rule };
  assert.equal(
    assessLicence(
      { ...licence, type: "Renamed Licence" },
      [record({ medical_type: "Old evidence name" })],
      dob,
      rules,
      at,
    ).valid,
    true,
  );
  assert.equal(
    assessLicence(
      { ...licence, type: "Unknown licence" },
      [record()],
      dob,
      {},
      at,
    ).valid,
    false,
  );
  assert.equal(
    assessLicence(
      licence,
      [],
      dob,
      { "raaus pilot certificate": { ...rule, required: false } },
      at,
    ).valid,
    true,
  );
});

test("active self-service evidence supports the licence after age 75", () => {
  const olderDob = new Date(1951, 8, 10);
  const medical = record({
    status: "active",
    document_id: "proof",
    expires_on: "2027-09-10",
    issued_on: null,
  });
  assert.equal(assessLicence(licence, [medical], olderDob, {}, at).valid, true);
  assert.equal(
    assessLicence(
      licence,
      [{ ...medical, document_id: null }],
      olderDob,
      {},
      at,
    ).valid,
    false,
  );
});

test('medical warnings distinguish missing declarations from missing licence validity', () => {
  const missing = assessLicence(licence, [], dob, {}, at);
  assert.equal(missing.valid, false);
  assert.match(missing.reason, /Licence is recorded.*medical declaration is missing/);
  assert.match(assessLicence(licence, [record({ status: 'pending' })], dob, {}, at).reason, /awaiting verification/);
  assert.match(assessLicence(licence, [record({ validity_mode: 'expiry_date', expires_on: '2025-01-01' })], dob, {}, at).reason, /expired before or during/);
  assert.match(assessLicence(licence, [record()], undefined, {}, at).reason, /Date of birth required/);
  assert.match(assessLicence(licence, [record()], new Date(1940, 0, 1), {}, at).reason, /Supporting document required/);
  assert.match(assessLicence({ ...licence, isActive: false }, [], dob, {}, at).reason, /Licence is inactive/);
});

test('flight medical matching supports qualified pilots and keeps instructor and registration limits', () => {
  const med = (type_id: string) => record({ type_id, validity_mode: 'expiry_date', expires_on: '2027-01-01' });
  const ppl = { ...licence, type: 'CASA Private Pilot Licence (PPL)' };
  const atpl = { ...licence, type: 'CASA Air Transport Pilot Licence (ATPL)' };
  const configured = {
    'raaus pilot certificate': {
      required: true,
      acceptedMedicalTypeIds: ['casa-class-5', 'casa-class-3'],
      instructorMedicalTypeIds: ['casa-basic-class-2', 'casa-class-3'],
    },
  };
  for (const id of ['casa-basic-class-2', 'casa-rampc', 'raaus-pilot-medical-med001']) {
    assert.equal(assessLicence(licence, [med(id)], dob, configured, at).valid, true);
    assert.equal(assessLicence(licence, [med(id)], dob, configured, at, at, true).valid, false);
  }
  for (const id of ['casa-class-5', 'casa-class-3']) {
    assert.equal(assessLicence(licence, [med(id)], dob, configured, at).valid, false);
  }
  assert.equal(assessLicence(ppl, [med('casa-class-5')], dob, {}, at).valid, true);
  assert.equal(assessLicence(ppl, [med('casa-class-5')], dob, {}, at, at, false, false, []).valid, false);
  assert.equal(assessLicence(ppl, [med('raaus-medical-declaration')], dob, {}, at).valid, false);
  assert.equal(assessLicence(atpl, [med('casa-class-2')], dob, {}, at, at, false, true).valid, true);
});
