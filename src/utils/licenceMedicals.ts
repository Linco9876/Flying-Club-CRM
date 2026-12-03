import type { Licence } from "../types";

import { medicalRecordCurrency, type MedicalRecord } from "./medicalRecords.ts";



export interface LicenceMedicalRule {

  required: boolean;

  acceptedMedicalTypeIds: string[];

  instructorMedicalTypeIds: string[];

}

export type LicenceMedicalRequirements = Record<string, LicenceMedicalRule>;

export const CASA_CLASS_TWO_DUAL_LAST_DAY = '2027-05-31';

export const licenceKey = (name: string) => name.trim().toLowerCase();

export function defaultLicenceMedicalRule(name: string): LicenceMedicalRule {

  const key = licenceKey(name);

  const casa = ["casa-class-1", "casa-class-2"];

  if (key === "raaus pilot certificate")

    return {

      required: true,

      acceptedMedicalTypeIds: [

        "raaus-medical-declaration",


        "raaus-instructor-medical-med003",

        ...casa,

      ],

      instructorMedicalTypeIds: ["raaus-instructor-medical-med003", ...casa],

    };

  if (

    [

      "casa recreational pilot licence (rpl)",

      "casa private pilot licence (ppl)",

    ].includes(key)

  )

    return {

      required: true,

      acceptedMedicalTypeIds: casa,

      instructorMedicalTypeIds: casa,

    };

  if (

    [

      "casa commercial pilot licence (cpl)",

      "casa air transport pilot licence (atpl)",

    ].includes(key)

  )

    return {

      required: true,

      acceptedMedicalTypeIds: ["casa-class-1"],

      instructorMedicalTypeIds: ["casa-class-1"],

    };

  return {

    required: true,

    acceptedMedicalTypeIds: [],

    instructorMedicalTypeIds: [],

  };

}

export function licenceMedicalRule(

  name: string,

  rules: LicenceMedicalRequirements = {},

) {

  return rules[licenceKey(name)] ?? defaultLicenceMedicalRule(name);

}

export function assessLicence(

  licence: Licence,

  records: MedicalRecord[] | undefined,

  dateOfBirth: Date | undefined,

  rules: LicenceMedicalRequirements = {},

  at = new Date(),

  through = at,

  instructing = false,

  allowClass2ForCpl = false,

): { valid: boolean; reason: string } {

  if (

    (licence.verificationStatus ?? "verified") !== "verified" ||

    !licence.isActive

  )

    return { valid: false, reason: !licence.isActive ? "Licence is inactive" : "Licence is awaiting verification or has not been approved" };

  const day = (value: Date) =>

    new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();

  if (licence.dateObtained && day(new Date(licence.dateObtained)) > day(at))

    return { valid: false, reason: "Licence is not yet effective" };

  if (licence.expiryDate && day(new Date(licence.expiryDate)) < day(through))

    return { valid: false, reason: "Licence expired" };

  if (records?.some((record) => record.status === "suspended"))

    return {

      valid: false,

      reason: "Medical restriction requires staff review",

    };

  const rule = licenceMedicalRule(licence.type, rules);

  if (!rule.required)

    return {

      valid: true,

      reason: "Valid — no medical required for this licence",

    };

  const configured = instructing

    ? rule.instructorMedicalTypeIds

    : rule.acceptedMedicalTypeIds;

  if (!configured.length)

    return { valid: false, reason: "Medical requirements need configuration" };

  const accepted = allowClass2ForCpl && licenceKey(licence.type) === 'casa commercial pilot licence (cpl)'
    ? [...configured, 'casa-class-2']
    : configured;

  const current = (record: MedicalRecord, date: Date) =>

    ["current", "expiring"].includes(

      medicalRecordCurrency(record, dateOfBirth, date).state,

    );

  const valid =

    records?.some(

      (record) =>

        ["active", "verified", "legacy"].includes(record.status) &&

        accepted.includes(record.type_id || "") &&

        current(record, at) &&

        current(record, through),

    ) ?? false;

  if (valid) return { valid: true, reason: "Valid — accepted medical current" };

  const applicable = (records || []).filter(record =>

    accepted.includes(record.type_id || '') && !['superseded', 'withdrawn'].includes(record.status),

  );

  if (!applicable.length) return {

    valid: false,

    reason: 'Licence is recorded, but an accepted medical or medical declaration is missing. Add it to the pilot’s medical records.',

  };

  const details = Array.from(new Set(applicable.map(record => {

    if (record.status === 'pending') return `${record.medical_type}: awaiting verification`;

    const start = medicalRecordCurrency(record, dateOfBirth, at);

    const end = medicalRecordCurrency(record, dateOfBirth, through);

    const issue = ['current', 'expiring'].includes(start.state) ? end : start;

    return `${record.medical_type}: ${issue.state === 'expired' ? 'expired before or during the booking' : issue.label}`;

  })));

  return {

    valid: false,

    reason: `Licence is recorded, but its medical/declaration requirement is not met. ${details.join('; ')}. Update the pilot’s medical records or ask staff to review them.`,

  };

}

