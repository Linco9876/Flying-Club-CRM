import { loadPagedQuery } from '../utils/trainingRecordQueries';
import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabase";

export type InstructorComplianceCheckType =
  "initial_issue" | "sp_check" | "renewal";
export type InstructorComplianceLevel = "instructor" | "senior_instructor";
export type InstructorComplianceOutcome =
  "not_assessed" | "satisfactory" | "unsatisfactory";
export type InstructorComplianceItemResult =
  "not_assessed" | "satisfactory" | "unsatisfactory";

export interface InstructorComplianceCourse {
  id: string;
  name: string;
  description: string;
  version: string;
  sourceDocuments: Array<{ name: string; purpose: string }>;
  checkType?: Exclude<InstructorComplianceCheckType, "initial_issue">;
  isActive: boolean;
}

export interface InstructorComplianceCourseItem {
  id: string;
  courseId: string;
  section: string;
  code: string;
  title: string;
  guidance: string;
  sortOrder: number;
  required: boolean;
  applicableLevels: InstructorComplianceLevel[];
  applicableCheckTypes: InstructorComplianceCheckType[];
}

export interface InstructorComplianceChecklistResult {
  itemId: string;
  code: string;
  title: string;
  result: InstructorComplianceItemResult;
  notes: string;
}

export interface InstructorComplianceRecord {
  id: string;
  courseId: string;
  candidateInstructorId: string;
  examinerCfiId: string;
  bookingId?: string;
  flightLogId?: string;
  checkType: InstructorComplianceCheckType;
  instructorLevel: InstructorComplianceLevel;
  checkDate: string;
  status: "draft" | "completed" | "remedial_required" | "voided";
  outcome: InstructorComplianceOutcome;
  groundMinutes: number;
  flightMinutes: number;
  briefingLesson: string;
  emergencyControlPlanConfirmed: boolean;
  medicalSighted: boolean;
  logbookEntriesConfirmed: boolean;
  authoritySubmissionConfirmed: boolean;
  checklist: InstructorComplianceChecklistResult[];
  strengths: string;
  deficiencies: string;
  developmentPlan: string;
  cfiComments: string;
  raausFormPath?: string;
  raausFormName?: string;
  completedAt?: string;
  nextSpCheckDue?: string;
  nextRenewalDue?: string;
  createdAt: string;
  updatedAt: string;
}

export interface InstructorManualDueDate {
  id: string;
  instructor_id: string;
  check_type: 'sp_check' | 'renewal';
  due_date: string;
  notes: string;
  recorded_by: string;
  recorded_at: string;
}

export interface SaveInstructorComplianceRecord {
  id?: string;
  courseId: string;
  candidateInstructorId: string;
  examinerCfiId: string;
  bookingId?: string;
  flightLogId?: string;
  checkType: InstructorComplianceCheckType;
  instructorLevel: InstructorComplianceLevel;
  checkDate: string;
  status: "draft" | "completed" | "remedial_required";
  outcome: InstructorComplianceOutcome;
  groundMinutes: number;
  flightMinutes: number;
  briefingLesson: string;
  emergencyControlPlanConfirmed: boolean;
  medicalSighted: boolean;
  logbookEntriesConfirmed: boolean;
  authoritySubmissionConfirmed: boolean;
  checklist: InstructorComplianceChecklistResult[];
  strengths: string;
  deficiencies: string;
  developmentPlan: string;
  cfiComments: string;
  raausFormPath?: string;
  raausFormName?: string;
}

export interface SaveInstructorComplianceTemplate {
  id?: string;
  name: string;
  description: string;
  version: string;
  sourceDocuments: Array<{ name: string; purpose: string }>;
  checkType: Exclude<InstructorComplianceCheckType, "initial_issue">;
  isActive: boolean;
  items: Array<{
    section: string;
    code: string;
    title: string;
    guidance: string;
    required: boolean;
    applicableLevels: InstructorComplianceLevel[];
    applicableCheckTypes: InstructorComplianceCheckType[];
  }>;
}

const mapCourse = (value: unknown): InstructorComplianceCourse => {
  const row = value as Record<string, unknown>;
  return {
    id: row.id,
    name: row.name,
    description: row.description || "",
    version: row.version || "1.0",
    sourceDocuments: Array.isArray(row.source_documents)
      ? (row.source_documents as Array<{ name: string; purpose: string }>)
      : [],
    checkType:
      row.check_type === "renewal" || row.check_type === "sp_check"
        ? row.check_type
        : undefined,
    isActive: row.is_active !== false,
  } as InstructorComplianceCourse;
};

const mapItem = (value: unknown): InstructorComplianceCourseItem => {
  const row = value as Record<string, unknown>;
  return {
    id: row.id,
    courseId: row.course_id,
    section: row.section,
    code: row.code,
    title: row.title,
    guidance: row.guidance || "",
    sortOrder: row.sort_order || 0,
    required: row.required !== false,
    applicableLevels: Array.isArray(row.applicable_levels)
      ? row.applicable_levels
      : [],
    applicableCheckTypes: Array.isArray(row.applicable_check_types)
      ? row.applicable_check_types
      : [],
  } as InstructorComplianceCourseItem;
};

const mapRecord = (value: unknown): InstructorComplianceRecord => {
  const row = value as Record<string, unknown>;
  return {
    id: row.id,
    courseId: row.course_id,
    candidateInstructorId: row.candidate_instructor_id,
    examinerCfiId: row.examiner_cfi_id,
    bookingId: row.booking_id || undefined,
    flightLogId: row.flight_log_id || undefined,
    checkType: row.check_type,
    instructorLevel: row.instructor_level,
    checkDate: row.check_date,
    status: row.status,
    outcome: row.outcome,
    groundMinutes: row.ground_minutes || 0,
    flightMinutes: row.flight_minutes || 0,
    briefingLesson: row.briefing_lesson || "",
    emergencyControlPlanConfirmed:
      row.emergency_control_plan_confirmed === true,
    medicalSighted: row.medical_sighted === true,
    logbookEntriesConfirmed: row.logbook_entries_confirmed === true,
    authoritySubmissionConfirmed:
      row.authority_submission_confirmed === true,
    checklist: Array.isArray(row.checklist) ? row.checklist : [],
    strengths: row.strengths || "",
    deficiencies: row.deficiencies || "",
    developmentPlan: row.development_plan || "",
    cfiComments: row.cfi_comments || "",
    raausFormPath: row.raaus_form_path || undefined,
    raausFormName: row.raaus_form_name || undefined,
    completedAt: row.completed_at || undefined,
    nextSpCheckDue: row.next_sp_check_due || undefined,
    nextRenewalDue: row.next_renewal_due || undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  } as InstructorComplianceRecord;
};

export function useInstructorCompliance(
  options: boolean | { enabled?: boolean; includeRecords?: boolean } = true,
) {
  const enabled =
    typeof options === "boolean" ? options : (options.enabled ?? true);
  const includeRecords =
    typeof options === "boolean" ? true : (options.includeRecords ?? true);
  const [courses, setCourses] = useState<InstructorComplianceCourse[]>([]);
  const [items, setItems] = useState<InstructorComplianceCourseItem[]>([]);
  const [records, setRecords] = useState<InstructorComplianceRecord[]>([]);
  const [manualDueDates, setManualDueDates] = useState<InstructorManualDueDate[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);

  const fetchCompliance = useCallback(async () => {
    if (!enabled) {
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      let courseQuery = supabase
        .from("instructor_compliance_courses")
        .select("*")
        .order("created_at");
      if (!includeRecords) courseQuery = courseQuery.eq("is_active", true);
      const baseQueries = [
        courseQuery,
        supabase
          .from("instructor_compliance_course_items")
          .select("*")
          .order("sort_order"),
      ] as const;
      const recordQuery = supabase
        .from("instructor_compliance_records")
        .select("*")
        .is("voided_at", null)
        .order("check_date", { ascending: false });
      const [courseResult, itemResult, recordResult, manualResult] = includeRecords
        ? await Promise.all([...baseQueries, loadPagedQuery((from, to) => recordQuery.order('id').range(from, to)), loadPagedQuery((from, to) => supabase.from('instructor_manual_due_dates').select('*').order('recorded_at', {ascending:false}).order('id').range(from,to))])
        : [...(await Promise.all(baseQueries)), null, null];

      if (courseResult.error) throw courseResult.error;
      if (itemResult.error) throw itemResult.error;

      setCourses((courseResult.data || []).map(mapCourse));
      setItems((itemResult.data || []).map(mapItem));
      if (includeRecords) {
        if (!recordResult) throw new Error("Instructor records did not load");
        if (recordResult.error) throw recordResult.error;
        setRecords((recordResult.data || []).map(mapRecord));
        if (manualResult?.error) throw manualResult.error;
        setManualDueDates((manualResult?.data || []) as InstructorManualDueDate[]);
      } else {
        setRecords([]);
      }
      setError(null);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Failed to load instructor compliance records";
      console.error("Error loading instructor compliance:", err);
      setError(message);
    } finally {
      setLoading(false);
    }
  }, [enabled, includeRecords]);

  useEffect(() => {
    void fetchCompliance();
  }, [fetchCompliance]);

  const saveRecord = useCallback(
    async (input: SaveInstructorComplianceRecord) => {
      const row = {
        course_id: input.courseId,
        candidate_instructor_id: input.candidateInstructorId,
        examiner_cfi_id: input.examinerCfiId,
        booking_id: input.bookingId || null,
        flight_log_id: input.flightLogId || null,
        check_type: input.checkType,
        instructor_level: input.instructorLevel,
        check_date: input.checkDate,
        status: input.status,
        outcome: input.outcome,
        ground_minutes: input.groundMinutes,
        flight_minutes: input.flightMinutes,
        briefing_lesson: input.briefingLesson,
        emergency_control_plan_confirmed: input.emergencyControlPlanConfirmed,
        medical_sighted: input.medicalSighted,
        logbook_entries_confirmed: input.logbookEntriesConfirmed,
        authority_submission_confirmed: input.authoritySubmissionConfirmed,
        checklist: input.checklist,
        strengths: input.strengths,
        deficiencies: input.deficiencies,
        development_plan: input.developmentPlan,
        cfi_comments: input.cfiComments,
        raaus_form_path: input.raausFormPath || null,
        raaus_form_name: input.raausFormName || null,
      };

      const table = supabase.from("instructor_compliance_records");
      const request = input.id
        ? table.update(row).eq('id', input.id).eq('status', 'draft').eq('examiner_cfi_id', input.examinerCfiId)
        : table.insert(row);
      const { data, error: saveError } = await request.select('*').single();
      if (saveError) throw saveError;
      const saved = mapRecord(data);
      setRecords((current) => [saved, ...current.filter(record => record.id !== saved.id)]);
      if (saved.status === 'completed' || saved.status === 'remedial_required') {
        // The transactional outbox retries independently if this request fails.
        void supabase.functions.invoke('send-instructor-acknowledgement', { body: { reviewRecordId: saved.id } })
          .then(({ error }) => { if (error) console.warn('Instructor acknowledgement queued for retry'); })
          .catch(() => console.warn('Instructor acknowledgement queued for retry'));
      }
      return saved;
    },
    [],
  );

  const uploadRenewalForm = useCallback(
    async (candidateId: string, file: File) => {
      const extension = file.name.includes(".")
        ? file.name.split(".").pop()
        : "bin";
      const uniqueName = `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
      const path = `${candidateId}/${uniqueName}.${extension}`;
      const { error: uploadError } = await supabase.storage
        .from("instructor-compliance-forms")
        .upload(path, file, { upsert: false });
      if (uploadError) throw uploadError;
      return { path, name: file.name };
    },
    [],
  );

  const deleteRenewalForm = useCallback(async (path: string) => {
    const { error: deleteError } = await supabase.storage
      .from("instructor-compliance-forms")
      .remove([path]);
    if (deleteError) throw deleteError;
  }, []);

  const createFormUrl = useCallback(async (path: string) => {
    const { data, error: urlError } = await supabase.storage
      .from("instructor-compliance-forms")
      .createSignedUrl(path, 120);
    if (urlError) throw urlError;
    return data.signedUrl;
  }, []);

  const saveTemplate = useCallback(
    async (input: SaveInstructorComplianceTemplate) => {
      const { data, error: saveError } = await supabase.rpc(
        "save_instructor_compliance_template",
        {
          p_course_id: input.id || null,
          p_name: input.name,
          p_description: input.description,
          p_version: input.version,
          p_source_documents: input.sourceDocuments,
          p_check_type: input.checkType,
          p_is_active: input.isActive,
          p_items: input.items.map((item) => ({
            section: item.section,
            code: item.code,
            title: item.title,
            guidance: item.guidance,
            required: item.required,
            applicable_levels: item.applicableLevels,
            applicable_check_types: item.applicableCheckTypes,
          })),
        },
      );
      if (saveError) throw saveError;
      await fetchCompliance();
      return data as string;
    },
    [fetchCompliance],
  );

  return {
    courses,
    items,
    records,
    manualDueDates,
    loading,
    error,
    refetch: fetchCompliance,
    saveRecord,
    saveTemplate,
    uploadRenewalForm,
    deleteRenewalForm,
    createFormUrl,
  };
}
