import type { MedicalRecord } from '../utils/medicalRecords';
export type UserRole = 'admin' | 'cfi' | 'senior_instructor' | 'instructor' | 'pilot' | 'student';

export type PortalAccessScope = 'full' | 'trial_voucher' | 'guest_placeholder';

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  roles?: UserRole[];
  phone?: string;
  mobilePhone?: string;
  homePhone?: string;
  workPhone?: string;
  address?: string;
  dateOfBirth?: Date;
  emergencyContactUpdatedAt?: string;
  emergencyContact?: {
    name: string;
    phone: string;
    relationship: string;
  };
  preferredAircraftId?: string;
  avatar?: string;
  coverPhoto?: string;
  isAvailable?: boolean;
  isSeniorInstructor?: boolean;
  isActive?: boolean;
  portalAccessScope?: PortalAccessScope;
  xeroContactId?: string;
  xeroContactName?: string;
  xeroContactEmail?: string;
  xeroContactSyncStatus?: 'not_linked' | 'linked' | 'queued' | 'syncing' | 'synced' | 'needs_review' | 'failed';
  xeroContactSyncError?: string | null;
  xeroContactLastSyncedAt?: string | null;
}

export interface Student extends User {
  raausId?: string;
  casaId?: string;
  medicalRecords?: MedicalRecord[];
  medicalType?: string;
  medicalExpiry?: Date;
  medicalRequired?: boolean;
  medicalRequirementReason?: 'operating_role' | 'course' | 'not_required';
  medicalRequirementCourseTitle?: string;
  medicalValidityMode?: 'expiry_date' | 'until_age';
  medicalValidUntilAge?: number | null;
  licenceExpiry?: Date;
  lastRaausBfrDate?: Date;
  lastCasaAfrDate?: Date;
  /** @deprecated Compatibility alias for lastRaausBfrDate. */
  lastFlightReview?: Date;
  occupation?: string;
  alternatePhone?: string;
  endorsements: Endorsement[];
  licences: Licence[];
}

export interface AircraftRate {
  levies?: import('../utils/aircraftLevies').AircraftLevy[];
  id: string;
  aircraftId: string;
  flightTypeId: string;
  flightTypeName?: string;
  chargeType: 'tach' | 'flat' | 'per_pax' | 'free' | 'not_used';
  soloRate: number;
  dualRate: number;
  flatSurcharge: number;
  weekendSurcharge: number;
  defaultPaymentMethodId: string | null;
  defaultPaymentMethodName?: string;
  includedTaxes: number;
}

export interface Aircraft {
  privateBookingEnabled?: boolean;
  id: string;
  registration: string;
  make: string;
  model: string;
  type: 'single-engine' | 'multi-engine' | 'helicopter';
  status: 'serviceable' | 'unserviceable' | 'maintenance';
  hourlyRate: number;
  totalHours: number;
  lastMaintenance?: Date;
  nextMaintenance?: Date;
  seatCapacity?: number;
  fuelCapacity?: number;
  emptyWeight?: number;
  maxWeight?: number;
  tachStart?: number;
  requiredEndorsementType?: string | null;
  requiredEndorsementTypes?: string[];
  requiredAllEndorsementTypes?: string[];
  requiredLicenceTypes?: string[];
  requiredAllLicenceTypes?: string[];
  iconKey?: 'tecnam' | 'piper' | 'cessna' | 'sling' | 'twin' | string | null;
  xeroTrackingCategoryId?: string | null;
  xeroTrackingCategoryName?: string | null;
  xeroTrackingOptionId?: string | null;
  xeroTrackingOptionName?: string | null;
  xeroTrackingLastSyncedAt?: Date;
  xeroTrackingSyncError?: string | null;
  autoGroundedUntil?: Date;
  autoGroundedByDefectId?: string | null;
  isAvailable?: boolean;
  isArchived?: boolean;
  archivedAt?: Date;
  archivedBy?: string | null;
  archiveReason?: string | null;
  defects: Defect[];
  rates?: AircraftRate[];
  aircraftRates?: {
    prepaid: number;
    payg: number;
    account: number;
  };
  instructorRates?: {
    prepaid: number;
    payg: number;
    account: number;
  };
}

export interface Booking {
  medicalOperation?: 'raaus_pilot' | 'casa_private' | 'casa_class1' | 'casa_private_class2' | 'casa_dual_class2' | null;
  privateAircraftType?: string;
  privateAircraftRegistration?: string;
  id: string;
  pilotId?: string;
  studentId?: string;
  instructorId?: string;
  externalInstructorName?: string;
  aircraftId?: string;
  startTime: Date;
  endTime: Date;
  paymentType: string;
  notes?: string;
  status: 'confirmed' | 'cancelled' | 'completed' | 'no-show' | 'pending_approval' | 'pending_supervision';
  bookingKind?: 'flight' | 'ground';
  hasConflict?: boolean;
  deletedAt?: Date;
  flightLog?: FlightLog;
  flight_logged?: boolean;
  groundSessionLog?: GroundSessionLog;
  ground_session_logged?: boolean;
  flightTypeId?: string;
  trialFlightVoucherId?: string;
  cancellationReasonId?: string;
  cancellationReasonName?: string;
  cancellationNotes?: string;
  cancellationFeeType?: 'none' | 'late_cancel' | 'no_show';
  cancellationFeeAmount?: number;
  cancelledAt?: Date;
  cancelledBy?: string;
  waitlistReason?: 'resource_conflict' | 'aircraft_grounding' | string;
  waitlistedByDefectId?: string;
  hirerName?: string;
  instructorName?: string;
  isGuestBooking?: boolean;
  guestName?: string;
  guestEmail?: string;
  guestPhone?: string;
  guestReviewConsent?: boolean;
  guestReviewConsentAt?: Date;
  casualContactId?: string;
  bookingPurpose?: BookingPurpose;
  location?: string;
  locationId?: string;
  dutyOverrideReason?: string;
  dutyAssessment?: DutyAssessment;
  supervisionRequired?: boolean;
  supervisionStatus?: 'not_required' | 'pending' | 'assigned' | 'acknowledged';
  supervisingInstructorId?: string;
  supervisingInstructorName?: string;
  membershipEligibilityStatus?: 'eligible' | 'not_eligible';
  membershipWarningCode?: string;
  membershipOverrideReason?: string;
  membershipOverriddenBy?: string;
  membershipOverriddenAt?: Date;
  membershipEligibilitySnapshot?: MembershipBookingAssessment;
  recurrenceSeriesId?: string;
  recurrenceOccurrenceIndex?: number;
  recurrenceOccurrenceCount?: number;
  recurrenceNotificationsFinalisedAt?: Date;
}

export type MembershipClassCode = string;
export type MembershipApplicationStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn' | 'auto_commenced';
export type MembershipLegalStatus = 'current' | 'ceased_non_payment' | 'resigned' | 'expelled' | 'deceased';
export type MembershipFeeDisposition = 'invoice_required' | 'invoiced' | 'paid' | 'waived' | 'fee_exempt' | 'overdue' | 'ceased';
export type MembershipRolloutMode = 'information_only' | 'staff_warning' | 'enforced';
export type MembershipProrationMethod = 'daily' | 'monthly' | 'none';
export type MembershipPaymentMethod = 'invoice' | 'becs' | 'card';
export type MembershipPaymentAuthorityStatus = 'not_required' | 'pending' | 'ready' | 'failed' | 'cancelled';
export type MembershipChangeStatus = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'applied' | 'needs_review';
export type MembershipChangeTiming = 'immediate' | 'next_renewal';

export interface MembershipClass {
  id: string;
  code: MembershipClassCode;
  name: string;
  description: string;
  annualFee: number;
  hasVotingRights: boolean;
  canSelfBookAircraft: boolean;
  isFeeExempt: boolean;
  isActive: boolean;
  sortOrder: number;
  xeroItemCode?: string | null;
  xeroAccountCode?: string | null;
}

export interface MembershipApplication {
  id: string;
  userId: string;
  membershipClassId: string;
  status: MembershipApplicationStatus;
  residentialAddress: string;
  serviceAddress: string;
  dateOfBirth?: string | null;
  guardianName?: string | null;
  guardianConsent: boolean;
  submittedAt: string;
  automaticCommencementAt: string;
  decidedAt?: string | null;
  decidedBy?: string | null;
  decisionReason?: string | null;
  userName?: string;
  userEmail?: string;
  membershipClassName?: string;
  membershipClassCode?: MembershipClassCode;
}

export interface MembershipStatusEvent {
  id: string;
  membershipId?: string | null;
  applicationId?: string | null;
  userId: string;
  eventType: string;
  eventAt: string;
  actorId?: string | null;
  details: Record<string, unknown>;
}

export interface ClubMembership {
  id: string;
  userId: string;
  membershipClassId: string;
  applicationId?: string | null;
  legalStatus: MembershipLegalStatus;
  commencedAt: string;
  commencementMethod: 'committee_approval' | 'automatic_30_day' | 'legacy_import' | 'reinstatement';
  endedAt?: string | null;
  endReason?: string | null;
  userName?: string;
  userEmail?: string;
  userIsActive?: boolean;
  xeroLinked?: boolean;
  membershipClassName?: string;
  membershipClassCode?: MembershipClassCode;
  hasVotingRights?: boolean;
  canSelfBookAircraft?: boolean;
  dateOfBirth?: string | null;
}

export type BookingPurpose =
  | 'standard'
  | 'trial_flight'
  | 'casual_flight'
  | 'visitor_instruction'
  | 'external_flight_review'
  | 'external_flight_test';

export interface MembershipChangeRequest {
  id: string;
  membershipId: string;
  userId: string;
  fromMembershipClassId: string;
  toMembershipClassId: string;
  status: MembershipChangeStatus;
  requestedEffectiveTiming: MembershipChangeTiming;
  effectiveOn: string;
  requestReason: string;
  requestedBy?: string | null;
  submittedAt: string;
  decidedAt?: string | null;
  decidedBy?: string | null;
  decisionReason?: string | null;
  appliedAt?: string | null;
  userName?: string;
  userEmail?: string;
  fromMembershipClassName?: string;
  fromMembershipClassCode?: MembershipClassCode;
  toMembershipClassName?: string;
  toMembershipClassCode?: MembershipClassCode;
}

export interface MembershipFinancialPeriod {
  paymentFirst?: boolean;
  id: string;
  membershipId: string;
  financialYearStart: string;
  financialYearEnd: string;
  standardFee: number;
  membershipFeeAmount: number;
  scholarshipContributionAmount: number;
  amountDue: number;
  feeDisposition: MembershipFeeDisposition;
  dueDate: string;
  graceExpiresAt: string;
  financiallyClearedAt?: string | null;
  xeroInvoiceId?: string | null;
  xeroInvoiceNumber?: string | null;
  xeroInvoiceStatus?: string | null;
  xeroAmountDue?: number | null;
  xeroLastSyncedAt?: string | null;
  xeroSyncError?: string | null;
  billingSyncStatus?: 'queued' | 'processing' | 'succeeded' | 'failed' | 'needs_review' | null;
  billingSyncAttempts: number;
  billingSyncNextAttemptAt?: string | null;
  billingSyncError?: string | null;
  billingSyncUpdatedAt?: string | null;
  waiverReason?: string | null;
  waiverType?: string | null;
  waiverAuthorityReference?: string | null;
  waiverAuthorisedBy?: string | null;
  waiverAuthorisedAt?: string | null;
}

export interface MembershipPaymentPreference {
  userId: string;
  paymentMethod: MembershipPaymentMethod;
  autoRenew: boolean;
  useCreditFirst?: boolean;
  scholarshipRecurring?: boolean;
  scholarshipContributionEnabled: boolean;
  scholarshipContributionAmount: number;
  authorityStatus: MembershipPaymentAuthorityStatus;
  paymentMethodDisplay?: string | null;
  consentAcceptedAt?: string | null;
  lastCollectionAttemptAt?: string | null;
  lastCollectionStatus?: string | null;
  lastCollectionError?: string | null;
  updatedAt: string;
}

export interface MembershipSettings {
  rolloutMode: MembershipRolloutMode;
  financialYearStartMonth: number;
  financialYearStartDay: number;
  automaticCommencementDays: number;
  nonPaymentGraceDays: number;
  xeroStatusStaleHours: number;
  xeroMembershipItemCode?: string | null;
  xeroScholarshipItemCode?: string | null;
  xeroScholarshipAccountCode?: string | null;
  scholarshipContributionAvailable: boolean;
  scholarshipDefaultAmount: number;
  scholarshipMinimumAmount: number;
  requireStaffOverrideReason: boolean;
  prorationMethod: MembershipProrationMethod;
  minimumProratedFee: number;
  renewalInvoiceLeadDays: number;
  renewalReminderDaysBeforeDue: number[];
  overdueReminderDays: number[];
  technicalRetryMinutes: number[];
  paymentRetryDays: number[];
  waiverTypes: string[];
  requireWaiverAuthorityReference: boolean;
  statutoryRegisterCleanupDays: number;
}

export interface MembershipBookingAssessment {
  eligible: boolean;
  reasonCode: string;
  message: string;
  isGuest: boolean;
  legalStatus?: MembershipLegalStatus | null;
  membershipClass?: MembershipClassCode | null;
  membershipClassName?: string | null;
  feeDisposition?: MembershipFeeDisposition | null;
  dueDate?: string | null;
  graceExpiresAt?: string | null;
  xeroLastSyncedAt?: string | null;
  rolloutMode: MembershipRolloutMode;
  staffOverrideAllowed: boolean;
  requiresStaffOverride?: boolean;
  blocked: boolean;
}

export interface DutyWarning {
  code: string;
  severity: 'warning' | 'cannot_assess';
  message: string;
}

export interface DutyAssessment {
  result: 'clear' | 'warning' | 'cannot_assess';
  warnings: DutyWarning[];
  ruleCodes?: string[];
  forecastStart?: string;
  forecastEnd?: string;
  forecastDutyHours?: number;
  forecastBookedHours?: number;
  effectiveDailyLimitHours?: number;
  previousRecordedDutyEnd?: string | null;
  rolling7DutyHours?: number;
  rolling14DutyHours?: number;
  rolling28FlightHours?: number;
  rolling365FlightHours?: number;
  openPriorDutyStart?: string | null;
  openPriorDutyCountedThrough?: string | null;
  dataSource?: string;
  engineVersion?: string;
}

export interface DutyBreak {
  id: string;
  dutyPeriodId: string;
  breakStart: Date;
  breakEnd: Date;
  breakType: 'break' | 'rest' | 'split_duty_rest';
  freeOfDuty: boolean;
  affectsCalculation: boolean;
  facility?: string;
  notes?: string;
}

export interface DutyPeriod {
  id: string;
  instructorId: string;
  instructorName?: string;
  dutyDate: string;
  plannedStart?: Date;
  plannedEnd?: Date;
  actualStart?: Date;
  actualEnd?: Date;
  location: string;
  status: 'draft' | 'active' | 'completed';
  isExternal: boolean;
  externalOrganisation?: string;
  flightMinutes: number;
  notes?: string;
  amendmentReason?: string;
  entrySource: 'manual' | 'mobile' | 'automatic_booking';
  autoStartedForBookingId?: string;
  autoClosedAtLimit: boolean;
  breakConfirmation?: 'taken' | 'not_taken';
  breakConfirmedAt?: Date;
  breaks: DutyBreak[];
  createdAt: Date;
  updatedAt: Date;
}

export type TrialFlightVoucherAircraftMode = 'tecnam' | 'archer' | 'specific';
export type TrialFlightVoucherStatus = 'draft' | 'issued' | 'redeemed' | 'booked' | 'expired' | 'cancelled';
export type TrialFlightVoucherPaymentStatus = 'manual' | 'pending' | 'paid' | 'failed' | 'refunded' | 'waived';

export interface TrialFlightVoucherProduct {
  id: string;
  name: string;
  description: string;
  aircraftMode: TrialFlightVoucherAircraftMode;
  aircraftIds: string[];
  /** First qualified, available instructor wins each online booking slot. */
  instructorIds: string[];
  upgradeProductIds?: string[];
  durationMinutes: number;
  price: number;
  addons?: TrialFlightVoucherAddon[];
  stripePriceId?: string;
  stripeTestPriceId?: string;
  stripeLivePriceId?: string;
  emailSubject: string;
  emailBody: string;
  bookingInstructions: string;
  isActive: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface TrialFlightVoucherAddon {
  id: string;
  name: string;
  description: string;
  price: number;
  isActive: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface TrialFlightVoucher {
  isTestMode?: boolean;
  id: string;
  productId: string;
  productName?: string;
  code: string;
  purchaserName: string;
  purchaserEmail: string;
  purchaserPhone?: string;
  recipientName?: string;
  recipientEmail?: string;
  sendToRecipient: boolean;
  recipientDeliveryAt?: Date;
  editableDeliveryRevision?: number;
  deliveredAt?: Date;
  status: TrialFlightVoucherStatus;
  paymentStatus?: TrialFlightVoucherPaymentStatus;
  paymentAmount?: number;
  paymentCurrency?: string;
  accountingStatus?: string;
  saleRecordedInXero?: boolean;
  redemptionRecordedInXero?: boolean;
  selectedAddons?: TrialFlightVoucherAddon[];
  stripeCheckoutSessionId?: string;
  stripePaymentIntentId?: string;
  paidAt?: Date;
  expiresAt?: Date;
  redeemedAt?: Date;
  redeemedByUserId?: string;
  redeemedByName?: string;
  redeemedByEmail?: string;
  bookedBookingId?: string;
  bookedBooking?: {
    id: string;
    startTime: Date;
    endTime: Date;
    status: Booking['status'];
    flightLogged?: boolean;
    aircraftRegistration?: string;
    aircraftType?: string;
    instructorName?: string;
  };
  notes?: string;
  createdBy?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface FlightLog {
  id: string;
  bookingId: string;
  landings: number;
  duration: number;
  tachStart: number;
  tachEnd: number;
  engineStart: number;
  engineEnd: number;
  totalCost: number;
  notes?: string;
}

export interface Endorsement {
  id: string;
  type: string;
  dateObtained?: Date;
  expiryDate?: Date;
  instructorId?: string | null;
  isActive: boolean;
}

export interface TrainingRecord {
  // Display attribution only; instructorId remains the record author for permissions/audit.
  bookingInstructorId?: string | null;
  flightReviewRecordId?: string;
  reviewDetails?: { status: string; continued: boolean; flightComments: string; findings: string; followUp: string };
  reviewChecklist?: Array<{ id: string; code: string; title: string; result: string; notes: string; carriedFromItemId?: string }>;
  id: string;
  studentId: string;
  bookingId?: string;
  flightLogId?: string;
  groundSessionLogId?: string;
  groundTimeMin?: number;
  courseId?: string;
  lessonId?: string;
  date: Date;
  bookingStartTime?: Date;
  aircraftId: string;
  aircraftType: string;
  registration: string;
  instructorId: string;
  dualTimeMin: number;
  soloTimeMin: number;
  comments: string;
  briefingComments: string;
  formalBriefing: boolean;
  criteriaGrades: Record<string, string>;
  lessonCodes: string[];
  nextLesson?: string;
  instructorProgressionApproved?: boolean;
  status: 'draft' | 'submitted' | 'locked';
  instructorSignatureUrl?: string;
  studentAck: boolean;
  studentAckName?: string;
  studentComments: string;
  instructorSignTimestamp?: Date;
  studentAckTimestamp?: Date;
  attachments: string[];
  auditLog: TrainingAuditEntry[];
  isFlightReview?: boolean;
  flightReviewType?: string;
  flightReviewResult?: 'pass' | 'fail' | 'not_assessed';
  flightReviewNotes?: string;
  pilotRoleGranted?: boolean;
  recordOrigin?: 'portal' | 'csv_import';
  importBatchId?: string;
  importedBy?: string;
  importSourceRow?: number;
  sourceInstructorName?: string;
  sourceOrganisation?: string;
  sourceReference?: string;
  sequences: TrainingSequenceResult[];
}

export interface TrainingSequenceResult {
  id: string;
  trainingRecordId: string;
  sequenceId: string;
  sequenceCode: string;
  sequenceTitle: string;
  competence: 'NC' | 'S' | 'C' | '-';
}

export interface SyllabusSequence {
  id: string;
  code: string;
  title: string;
  group: string;
  order: number;
  active: boolean;
}

export interface TrainingResource {
  id: string;
  type: 'document' | 'video' | 'link' | 'checklist';
  title: string;
  url?: string;
  notes?: string;
}

export interface TrainingExam {
  id: string;
  name: string;
  passMark: number;
}

export interface StudentExamResult {
  id: string;
  studentId: string;
  courseId?: string;
  examId: string;
  examName: string;
  score: number;
  passMark: number;
  result: 'pass' | 'fail';
  examDate: Date;
  notes: string;
  instructorId?: string;
  fileName?: string;
  fileType?: string;
  fileSize?: number;
  storagePath?: string;
  answerSheetOnly?: boolean;
  kdrRequired?: boolean;
  kdrCompleted?: boolean;
  kdrCompletionMethod?: 'verbal' | 'written' | 'not_required';
  kdrNotes?: string;
  kdrSignedOffBy?: string;
  kdrSignedOffAt?: Date;
  recordOrigin?: 'portal' | 'csv_import';
  importBatchId?: string;
  importedBy?: string;
  importSourceRow?: number;
  sourceInstructorName?: string;
  sourceOrganisation?: string;
  sourceReference?: string;
  createdAt: Date;
}

export type LessonGradingSystem = 'NC/S/C/-' | 'Pass or Fail' | 'Out of 100';

export interface LessonAssessmentCriterion {
  id: string;
  name: string;
  gradingSystem: LessonGradingSystem;
  /** Highest possible grade for this criterion (used for course-level display) */
  passingGrade: string;
}

export type LessonStudyAssetType = 'document' | 'image';

export interface LessonStudyAsset {
  id: string;
  type: LessonStudyAssetType;
  title: string;
  storagePath: string;
  fileName: string;
  mimeType?: string | null;
  sizeBytes?: number;
  notes?: string;
}

export interface GroundSessionDescriptionOption {
  requiresTrainingRecord?: boolean;
  id: string;
  name: string;
  description?: string;
  active: boolean;
  displayOrder: number;
  pricingMode: 'fixed' | 'flight_type_hourly';
  fixedRate: number;
  flightTypeId?: string | null;
  rates: GroundSessionRate[];
}

export interface GroundSessionRate {
  id?: string;
  descriptionOptionId: string;
  flightTypeId: string;
  enabled: boolean;
  hourlyRate: number;
}
// CFI is an additive authority role; the primary portal role remains admin/instructor.
export interface Licence {
  id: string;
  type: string;
  licenceNumber?: string;
  dateObtained?: Date;
  expiryDate?: Date;
  issuingAuthority?: string;
  instructorId?: string | null;
  sourceCourseId?: string | null;
  isActive: boolean;
  verificationStatus?: 'pending' | 'verified' | 'rejected';
  proofDocumentId?: string | null;
  submittedBy?: string | null;
  verifiedBy?: string | null;
  verifiedAt?: Date;
  rejectionReason?: string | null;
}

export interface GroundSessionLog {
  id: string;
  bookingId?: string;
  studentId: string;
  instructorId: string;
  startTime: string;
  endTime: string;
  durationHours: number;
  flightTypeId?: string;
  paymentType: string;
  descriptionOptionId?: string;
  descriptionText?: string;
  notes?: string;
  calculatedCost: number;
  paymentStatus: 'free' | 'pending' | 'paid';
  financialCaptureSuppressed?: boolean;
  invoiceApproved?: boolean;
  xeroInvoiceId?: string | null;
  xeroInvoiceNumber?: string | null;
  xeroInvoiceStatus?: string | null;
  xeroSyncStatus?: string | null;
  xeroSyncError?: string | null;
}

export interface TrainingLesson {
  id: string;
  sequenceId: string;
  sequenceCode: string;
  sequenceTitle: string;
  stage: 'ground' | 'flight' | 'simulator';
  durationMinutes: number;
  minCompetency: 'Introduce' | 'Practice' | 'Assess';
  keyExercises: string[];
  studentPreparation: string;
  instructorNotes: string;
  name: string;
  objective: string;
  flightExercises: string;
  theory: string;
  studyGuide?: string;
  studyAssets?: LessonStudyAsset[];
  /** Legacy per-lesson criteria — kept for backwards compat, prefer course.assessmentCriteria */
  assessmentCriteria: LessonAssessmentCriterion[];
  /** Map of course criterion id → passing grade for this specific lesson */
  passMarks: Record<string, string>;
  /** Map of course criterion id → whether this lesson requires two consecutive passing records before advancing */
  passMarkRepeatRequirements?: Record<string, boolean>;
  isFlightTest?: boolean;
  flightReviewTemplateId?: string;
}

export type CoursePurpose = 'training' | 'flight_review' | 'flight_test' | 'proficiency_check' | 'instructor_compliance';
export type CourseMedicalRequirementMode = 'none' | 'required' | 'age_threshold';

export interface ReviewChecklistTemplateItem {
  key: string;
  section: string;
  code: string;
  title: string;
  guidance: string;
  required: boolean;
}

export interface FlightReviewConfiguration {
  review_type: string;
  authority: 'raaus' | 'casa' | 'club' | 'other';
  outcome_scheme: 'completion' | 'pass_fail';
  minimum_ground_minutes: number;
  minimum_flight_minutes: number;
  validity_months: number;
  resets_flight_review: boolean;
  candidate_ack_required: boolean;
  aircraft_group_alternation_warning?: boolean;
  allowed_reviewer_roles: string[];
  required_evidence: Array<'logbook_entry' | 'authority_form' | 'external_test_report' | 'certificate' | 'other'>;
  source_documents: string[];
  checklist: ReviewChecklistTemplateItem[];
  requires_logbook_confirmation?: boolean;
  requires_authority_submission_confirmation?: boolean;
  requires_reviewer_summary?: boolean;
  completion_button_label?: string;
  reviewer_summary_label?: string;
  remedial_plan_label?: string;
  legacy_import?: boolean;
}

export interface TrainingModule {
  id: string;
  title: string;
  description: string;
  category: string;
  version: string;
  status: 'draft' | 'published';
  estimatedDurationHours: number;
  prerequisites: string[];
  objectives: string[];
  evaluationCriteria: string[];
  tags: string[];
  coursePurpose?: CoursePurpose;
  reviewConfiguration?: FlightReviewConfiguration | null;
  /** Course-level criteria shared across all lessons */
  assessmentCriteria: LessonAssessmentCriterion[];
  /** Whether this course normally asks students to acknowledge submitted lesson records */
  requiresStudentAcknowledgement?: boolean;
  /** Require repeated competency evidence before recommending solo or flight-test gate lessons */
  twoOccasionCompetencyRuleEnabled?: boolean;
  medicalRequirementMode?: CourseMedicalRequirementMode;
  medicalRequirementAge?: number | null;
  requiresFlyingDeclaration?: boolean;
  flyingDeclarationTitle?: string;
  flyingDeclarationText?: string;
  flyingDeclarationVersion?: number;
  requiresGuardianDeclarationForMinors?: boolean;
  guardianDeclarationTitle?: string;
  guardianDeclarationText?: string;
  completionEndorsementEnabled?: boolean;
  completionEndorsementType?: string;
  completionEndorsementExpiryMonths?: number | null;
  completionLicenceEnabled?: boolean;
  completionLicenceType?: string;
  completionLicenceExpiryMonths?: number | null;
  exams?: TrainingExam[];
  lessons: TrainingLesson[];
  resources: TrainingResource[];
  lastUpdated: Date;
  createdBy?: string;
}

export type SyllabusMatrixRowType = 'unit' | 'element' | 'criterion';
export type SyllabusMatrixStandard = 1 | 2 | 3;

export interface SyllabusMatrixRow {
  id: string;
  courseId: string;
  code: string;
  rowType: SyllabusMatrixRowType;
  unitCode?: string;
  elementCode?: string;
  parentCode?: string;
  description: string;
  sourceRowNumber?: number;
  sortOrder: number;
}

export interface SyllabusMatrixRequirement {
  id: string;
  courseId: string;
  lessonId?: string;
  matrixRowId: string;
  lessonSequenceCode: string;
  lessonColumnTitle: string;
  requiredStandard: SyllabusMatrixStandard;
  assessmentCriterionId?: string;
}

export interface StudentMatrixAssessment {
  id: string;
  studentId: string;
  courseId: string;
  lessonId?: string;
  trainingRecordId?: string;
  matrixRowId: string;
  achievedStandard?: SyllabusMatrixStandard;
  comments: string;
  instructorId?: string;
  assessedAt: Date;
}

export interface TrainingAuditEntry {
  id: string;
  timestamp: Date;
  userId: string;
  userName: string;
  action: string;
  changes: Record<string, unknown>;
}

export interface Defect {
  id: string;
  aircraftId: string;
  reportedBy: string;
  dateReported: Date;
  summary?: string;
  description: string;
  status: 'open' | 'mel' | 'fixed' | 'deferred';
  photos?: string[];
  melNotes?: string;
  fixNotes?: string;
  severity?: 'Minor' | 'Major' | 'Critical';
  location?: string;
  tachHours?: number;
  hobbsHours?: number;
  groundedAircraft?: boolean;
  groundingSource?: 'manual' | 'automatic' | null;
}

export interface Invoice {
  id: string;
  studentId: string;
  date: Date;
  items: InvoiceItem[];
  total: number;
  status: 'draft' | 'sent' | 'paid' | 'overdue';
}

export interface InvoiceItem {
  description: string;
  quantity: number;
  rate: number;
  total: number;
}

export interface Notification {
  id: string;
  userId: string;
  type: 'booking' | 'conflict' | 'cancellation' | 'reminder' | 'system' | 'training_record' | 'outstanding_record' | 'booking_approval' | 'licence_verification' | 'duty_auto_started' | 'duty_auto_closed' | 'duty_break_reminder';
  title: string;
  message: string;
  bookingId?: string;
  metadata?: Record<string, string>;
  isRead: boolean;
  createdAt: Date;
}

export interface BookingConflict {
  conflictType: 'aircraft' | 'instructor';
  conflictWith: string;
  conflictingBookingId: string;
}
