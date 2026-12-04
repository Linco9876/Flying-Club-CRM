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

const RESTRICTED_CASA_MEDICALS = ['casa-basic-class-2', 'casa-class-5', 'casa-rampc'];
const CASA_PRIVATE_LICENCES = ['casa recreational pilot licence (rpl)', 'casa private pilot licence (ppl)'];
const CASA_COMMERCIAL_LICENCES = ['casa commercial pilot licence (cpl)', 'casa air transport pilot licence (atpl)'];
const RAAUS_PILOT_MEDICALS = ['casa-basic-class-2', 'casa-rampc', 'raaus-pilot-medical-med001', 'driver-licence-medical'];

export function restrictedCasaMedicalsForWeight(weight?: number) {
  if (!weight) return RESTRICTED_CASA_MEDICALS;
  if (weight < 0) return [];
  return RESTRICTED_CASA_MEDICALS.filter(type => {
    if (type === 'casa-class-5') return weight <= 2000;
    if (type === 'casa-rampc') return weight <= 1500;
    return weight < 8618;
  });
}

function acceptedLicenceMedicalTypes(
  name: string,
  configured: string[],
  instructing: boolean,
  allowClass2ForCommercial: boolean,
  privateCasaMedicalTypes?: string[],
) {
  const key = licenceKey(name);
  const accepted = configured.filter(type => type !== 'casa-class-3');

  if (key === 'raaus pilot certificate') {
    const allowed = accepted.filter(type => type !== 'casa-class-5');
    return instructing
      ? allowed.filter(type => ![...RAAUS_PILOT_MEDICALS, 'raaus-medical-declaration'].includes(type))
      : [...allowed, ...RAAUS_PILOT_MEDICALS];
  }

  if (!key.startsWith('casa ')) return accepted;
  const casaMedicals = accepted.filter(type => !type.startsWith('raaus-') && type !== 'driver-licence-medical');
  const unrestricted = casaMedicals.filter(type => !RESTRICTED_CASA_MEDICALS.includes(type));

  if (CASA_COMMERCIAL_LICENCES.includes(key)) {
    const commercial = unrestricted.filter(type => type !== 'casa-class-2');
    return allowClass2ForCommercial ? [...commercial, 'casa-class-2'] : commercial;
  }
  if (instructing) return unrestricted;
  if (CASA_PRIVATE_LICENCES.includes(key)) {
    return [...unrestricted, ...(privateCasaMedicalTypes ?? RESTRICTED_CASA_MEDICALS)];
  }
  return casaMedicals;
}

export function defaultLicenceMedicalRule(name: string): LicenceMedicalRule {

  const key = licenceKey(name);

  const casa = ["casa-class-1", "casa-class-2"];

  if (key === "raaus pilot certificate")

    return {

      required: true,

      acceptedMedicalTypeIds: [

        "raaus-medical-declaration",


        "raaus-instructor-medical-med003",

        ...RAAUS_PILOT_MEDICALS,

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

      acceptedMedicalTypeIds: [...casa, ...RESTRICTED_CASA_MEDICALS],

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

  allowClass2ForCommercial = false,

  privateCasaMedicalTypes?: string[],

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

  const accepted = acceptedLicenceMedicalTypes(
    licence.type, configured, instructing, allowClass2ForCommercial, privateCasaMedicalTypes,
  );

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

