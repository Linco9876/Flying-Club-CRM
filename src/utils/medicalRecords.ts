import {
  evaluateMedicalCurrency,
  birthdayAtAge,
  DEFAULT_MEDICAL_TYPES,
  type MedicalCurrencyStatus,
  type MedicalTypeDefinition,
} from "./medicalRequirements.ts";

export const MEDICAL_OPERATIONS = {
  raaus_pilot: "RAAus flying",
  raaus_instructor: "RAAus instructing",
  casa_private: "CASA private flying",
  casa_class1: "Operations requiring Class 1",
} as const;
export type MedicalOperation = keyof typeof MEDICAL_OPERATIONS;
export interface MedicalRecord {
  id: string;
  user_id: string;
  medical_type: string;
  type_id: string | null;
  issued_on: string | null;
  expires_on: string | null;
  review_due_on: string | null;
  validity_mode: "expiry_date" | "until_age";
  valid_until_age: number | null;
  accepted_operations: MedicalOperation[];
  status:
    | "active"
    | "pending"
    | "verified"
    | "legacy"
    | "superseded"
    | "withdrawn"
    | "incomplete"
    | "suspended";
  restrictions: string | null;
  document_id: string | null;
  admin_confirmed_without_document?: boolean;
  review_state?: "not_required" | "pending" | "approved" | "changes_requested";
  review_note?: string | null;
  supersedes_id?: string | null;
  verified_at: string | null;
  verified_by: string | null;
  legacy_snapshot: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}
const restrictedMedicalOperationsByType: Record<string, MedicalOperation[]> = {
  'casa-basic-class-2': ['raaus_pilot', 'casa_private'],
  'casa-class-3': [],
  'casa-class-5': ['casa_private'],
  'casa-rampc': ['raaus_pilot', 'casa_private'],
  'raaus-pilot-medical-med001': ['raaus_pilot'],
};

export const defaultMedicalOperations = (name: string): MedicalOperation[] => {
  const clean = name.toLowerCase().trim();
  if (clean === "casa class 1")
    return ["raaus_pilot", "raaus_instructor", "casa_private", "casa_class1"];
  if (clean === "casa class 2")
    return ["raaus_pilot", "raaus_instructor", "casa_private"];
  if (clean === "raaus instructor medical (med003)")
    return ["raaus_pilot", "raaus_instructor"];
  if (
    clean === "raaus medical declaration" ||
    clean === "driver licence medical"
  )
    return ["raaus_pilot"];
  if (clean === "raaus pilot medical (med001)") return restrictedMedicalOperationsByType['raaus-pilot-medical-med001'];
  if (clean === "casa basic class 2") return restrictedMedicalOperationsByType['casa-basic-class-2'];
  if (clean === "casa rampc") return restrictedMedicalOperationsByType['casa-rampc'];
  if (clean === "casa class 5") return restrictedMedicalOperationsByType['casa-class-5'];
  return [];
};
export const dateOnly = (value: string | null | undefined) =>
  value ? new Date(`${value.slice(0, 10)}T00:00:00`) : undefined;
export const medicalRecordCurrency = (
  record: MedicalRecord,
  dateOfBirth?: Date | null,
  at = new Date(),
  warningDays = 60,
): MedicalCurrencyStatus => {
  const definition: MedicalTypeDefinition = {
    id: record.type_id || record.id,
    name: record.medical_type,
    validityMode: record.validity_mode,
    validUntilAge: record.valid_until_age,
    isActive: true,
  };
  if (record.validity_mode === "until_age") {
    if (
      !dateOfBirth ||
      Number.isNaN(dateOfBirth.getTime()) ||
      !record.valid_until_age
    ) {
      return {
        state: "missing_date_of_birth",
        label: "Date of birth required",
        effectiveExpiry: null,
        daysRemaining: null,
        definition,
      };
    }
    const birthday = birthdayAtAge(dateOfBirth, record.valid_until_age);
    const day = new Date(at.getFullYear(), at.getMonth(), at.getDate());
    if (day >= birthday) {
      if (!record.document_id && !record.admin_confirmed_without_document)
        return {
          state: "missing_document",
          label: "Supporting document required",
          effectiveExpiry: dateOnly(record.expires_on) || null,
          daysRemaining: null,
          definition,
        };
      definition.validityMode = "expiry_date";
    }
  }
  return evaluateMedicalCurrency({
    required: true,
    medicalType: record.medical_type,
    medicalExpiry: dateOnly(record.expires_on),
    dateOfBirth,
    definitions: [definition],
    at,
    warningDays,
  });
};

/** The age threshold changes the evidence needed; it does not ban the medical type. */
export function medicalEntryRequirements(
  definition:
    Pick<MedicalTypeDefinition, "validityMode" | "validUntilAge"> | undefined,
  dateOfBirth?: Date,
  at = new Date(),
) {
  const ageLimited = definition?.validityMode === "until_age";
  const birthday =
    ageLimited &&
    dateOfBirth &&
    !Number.isNaN(dateOfBirth.getTime()) &&
    definition.validUntilAge
      ? birthdayAtAge(dateOfBirth, definition.validUntilAge)
      : null;
  const underAge = Boolean(
    birthday &&
    new Date(at.getFullYear(), at.getMonth(), at.getDate()) < birthday,
  );
  return {
    missingDateOfBirth: Boolean(ageLimited && !birthday),
    documentRequired: !underAge,
    automaticExpiry:
      underAge && birthday
        ? `${birthday.getFullYear()}-${String(birthday.getMonth() + 1).padStart(2, "0")}-${String(birthday.getDate()).padStart(2, "0")}`
        : null,
  };
}
export interface MemberMedicalAssessment extends MedicalCurrencyStatus {
  record?: MedicalRecord;
  operation?: MedicalOperation;
  needsReview?: boolean;
}
export const assessMemberMedicals = ({
  records,
  operation,
  required = true,
  dateOfBirth,
  at = new Date(),
  warningDays = 60,
  medicalType,
  medicalExpiry,
  definitions = DEFAULT_MEDICAL_TYPES,
}: {
  records?: MedicalRecord[];
  operation?: MedicalOperation;
  required?: boolean;
  dateOfBirth?: Date | null;
  at?: Date;
  warningDays?: number;
  medicalType?: string | null;
  medicalExpiry?: Date | null;
  definitions?: MedicalTypeDefinition[];
}): MemberMedicalAssessment => {
  const base = evaluateMedicalCurrency({
    required,
    medicalType,
    medicalExpiry,
    dateOfBirth,
    definitions,
    at,
    warningDays,
  });
  if (!required) return base;
  if (records === undefined) return { ...base, needsReview: true }; // Loading/legacy callers only.
  if (records.some((record) => record.status === "suspended"))
    return {
      ...base,
      state: "expired",
      label: "Medical restriction requires staff review",
      needsReview: true,
      operation,
    };
  const applicable = records.filter(record => {
    if (!["active", "verified", "legacy"].includes(record.status)) return false;
    const type = record.type_id || '';
    const defaults = Object.hasOwn(restrictedMedicalOperationsByType, type) ? restrictedMedicalOperationsByType[type] : undefined;
    const accepted = record.accepted_operations.length > 0
      ? record.accepted_operations.filter(value => !defaults || defaults.includes(value))
      : defaults || [];
    return operation ? accepted.includes(operation) : accepted.length > 0;
  });
  const assessed = applicable.map((record) => ({
    ...medicalRecordCurrency(record, dateOfBirth, at, warningDays),
    record,
    operation,
  }));
  const rank = (item: MedicalCurrencyStatus) =>
    item.state === "current"
      ? 3
      : item.state === "expiring"
        ? 2
        : item.state === "expired"
          ? 0
          : 1;
  assessed.sort(
    (a, b) =>
      rank(b) - rank(a) ||
      (b.effectiveExpiry?.getTime() || 0) - (a.effectiveExpiry?.getTime() || 0),
  );
  if (!assessed.length)
    return {
      ...base,
      state: "missing_type",
      label: "No applicable medical recorded",
      needsReview: true,
      operation,
      effectiveExpiry: null,
      daysRemaining: null,
      definition: null,
    };
  return assessed[0];
};
export const medicalOperationForAircraft = (
  registration?: string | null,
  instructing = false,
): MedicalOperation | undefined => {
  if (/^VH[- ]/i.test((registration || "").trim())) return "casa_private";
  if (/^\d{2}[- ]\d{3,4}$/i.test((registration || "").trim()))
    return instructing ? "raaus_instructor" : "raaus_pilot";
  return undefined;
};
