import { SearchableSelect } from '../common/SearchableSelect';
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  FileUp,
  Loader2,
  ShieldCheck,
  X,
  XCircle,
} from "lucide-react";
import toast from "react-hot-toast";
import { format } from "date-fns";
import type { User } from "../../types";
import type { OutstandingFlightLog } from "../../hooks/useOutstandingRecords";
import {
  InstructorComplianceCheckType,
  InstructorComplianceChecklistResult,
  InstructorComplianceItemResult,
  InstructorComplianceLevel,
  useInstructorCompliance,
} from "../../hooks/useInstructorCompliance";
import { getInstructorCurrencyAfterCheck } from "../../utils/instructorComplianceCurrency";
import {
  canLeaveRequiredItemNotAssessed,
  deriveInstructorAssessmentOutcome,
} from "../../utils/instructorComplianceAssessment";
import {
  instructorComplianceSaveFailureMessage,
  type InstructorComplianceSaveStage,
} from "../../utils/instructorComplianceSave";
import { StudentFileLink } from "../Students/StudentFileLink";

interface InstructorComplianceRecordFormProps {
  flightLog: OutstandingFlightLog;
  isDraftSession?: boolean;
  initialDraftId?: string;
  availableFlights?: OutstandingFlightLog[];
  onDraftSaved?: () => void | Promise<void>;
  candidate: User;
  examiner: User;
  onClose: () => void;
  onCompleted: (flightLogId: string) => Promise<void> | void;
}

const resultOptions: Array<{
  value: InstructorComplianceItemResult;
  label: string;
  className: string;
}> = [
  {
    value: "not_assessed",
    label: "Not assessed",
    className:
      "border-gray-300 text-gray-600 dark:border-[#3b414c] dark:text-gray-300",
  },
  {
    value: "satisfactory",
    label: "Satisfactory",
    className: "border-emerald-500 text-emerald-700 dark:text-emerald-300",
  },
  {
    value: "unsatisfactory",
    label: "Needs attention",
    className: "border-red-500 text-red-700 dark:text-red-300",
  },
];

const formatCurrencyDate = (value?: string) =>
  value && /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? format(new Date(`${value}T00:00:00`), "d MMM yyyy")
    : value || "not recorded";

export const InstructorComplianceRecordForm: React.FC<
  InstructorComplianceRecordFormProps
> = ({ flightLog: originalFlightLog, candidate, examiner, onClose, onCompleted, isDraftSession: draftMode = false, initialDraftId, onDraftSaved, availableFlights = [] }) => {
  const [selectedFlight, setSelectedFlight] = useState<OutstandingFlightLog>();
  const flightLog = selectedFlight || originalFlightLog;
  const isDraftSession = draftMode && !selectedFlight;
  const attachableFlights = availableFlights.filter(log => log.log_kind !== 'ground'
    && log.training_record_status === 'pending' && log.student_id === candidate.id
    && log.instructor_id === examiner.id);
  const {
    courses,
    items,
    records,
    loading,
    error,
    saveRecord,
    uploadRenewalForm,
    deleteRenewalForm,
  } = useInstructorCompliance(true);
  const isSenior =
    candidate.roles?.includes("senior_instructor") ||
    candidate.role === "senior_instructor";
  const isClubInstructor = isSenior || candidate.role === 'instructor' || candidate.roles?.includes('instructor');
  const [externalLevel, setExternalLevel] = useState<InstructorComplianceLevel>('instructor');
  const instructorLevel: InstructorComplianceLevel = isClubInstructor ? (isSenior ? 'senior_instructor' : 'instructor') : externalLevel;
  const [savedDraftId, setSavedDraftId] = useState<string | undefined>(initialDraftId);
  const [savedAttachment, setSavedAttachment] = useState<{path: string; name: string} | undefined>();
  const initialDraftLoaded = useRef(false);
  const [courseId, setCourseId] = useState("");
  const [checkDate, setCheckDate] = useState(() =>
    format(new Date(flightLog.start_time), "yyyy-MM-dd"),
  );
  const [groundMinutes, setGroundMinutes] = useState(60);
  const [flightMinutes, setFlightMinutes] = useState(() =>
    Math.max(
      0,
      Math.round(
        ((flightLog.dual_time || 0) + (flightLog.solo_time || 0)) * 60,
      ),
    ),
  );
  const [briefingLesson, setBriefingLesson] = useState("");
  const [emergencyControlPlanConfirmed, setEmergencyControlPlanConfirmed] =
    useState(false);
  const [medicalSighted, setMedicalSighted] = useState(false);
  const [logbookEntriesConfirmed, setLogbookEntriesConfirmed] = useState(false);
  const [authoritySubmissionConfirmed, setAuthoritySubmissionConfirmed] =
    useState(false);
  const [results, setResults] = useState<
    Record<string, InstructorComplianceChecklistResult>
  >({});
  const [strengths, setStrengths] = useState("");
  const [deficiencies, setDeficiencies] = useState("");
  const [developmentPlan, setDevelopmentPlan] = useState("");
  const [cfiComments, setCfiComments] = useState("");
  const [renewalForm, setRenewalForm] = useState<File | null>(null);
  const [showTolerances, setShowTolerances] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const loadDraft = (id: string) => {
    const draft = records.find(record => record.id === id && record.status === 'draft' && record.candidateInstructorId === candidate.id && record.examinerCfiId === examiner.id);
    if (!draft) return;
    setRenewalForm(null);
    setSavedDraftId(draft.id); setCourseId(draft.courseId); setExternalLevel(draft.instructorLevel);
    if (isDraftSession) { setCheckDate(draft.checkDate); setFlightMinutes(draft.flightMinutes); }
    setGroundMinutes(draft.groundMinutes); setBriefingLesson(draft.briefingLesson);
    setEmergencyControlPlanConfirmed(draft.emergencyControlPlanConfirmed); setMedicalSighted(draft.medicalSighted);
    setLogbookEntriesConfirmed(draft.logbookEntriesConfirmed); setAuthoritySubmissionConfirmed(draft.authoritySubmissionConfirmed);
    setResults(Object.fromEntries(draft.checklist.map(item => [item.itemId, item])));
    setStrengths(draft.strengths); setDeficiencies(draft.deficiencies); setDevelopmentPlan(draft.developmentPlan); setCfiComments(draft.cfiComments);
    setSavedAttachment(draft.raausFormPath ? {path:draft.raausFormPath,name:draft.raausFormName || 'Renewal form'} : undefined);
  };
  useEffect(() => {
    if (!loading && initialDraftId && !initialDraftLoaded.current) { initialDraftLoaded.current = true; loadDraft(initialDraftId); }
  }, [loading, initialDraftId, records]);
  const saveDraft = async () => {
    if (!course || submitting) return;
    setSubmitting(true);
    let attachment = savedAttachment;
    let uploaded: {path: string; name: string} | undefined;
    let saved = false;
    try {
      if (renewalForm) { uploaded = await uploadRenewalForm(candidate.id, renewalForm); attachment = uploaded; }
      const result = await saveRecord({ id:savedDraftId, courseId:course.id, candidateInstructorId:candidate.id, examinerCfiId:examiner.id,
        bookingId:isDraftSession ? undefined : flightLog.booking_id, flightLogId:isDraftSession ? undefined : flightLog.id,
        checkType,instructorLevel,checkDate,status:'draft',outcome:'not_assessed',groundMinutes,flightMinutes,
        briefingLesson,emergencyControlPlanConfirmed,medicalSighted,logbookEntriesConfirmed,authoritySubmissionConfirmed,
        checklist:applicableItems.map(item => results[item.id] || {itemId:item.id,code:item.code,title:item.title,result:'not_assessed',notes:''}),
        strengths,deficiencies,developmentPlan,cfiComments,raausFormPath:attachment?.path,raausFormName:attachment?.name });
      saved = true; setSavedDraftId(result.id); setSavedAttachment(attachment); setRenewalForm(null);
      await onDraftSaved?.(); toast.success('Instructor review draft saved');
    } catch (error) { if (uploaded && !saved) await deleteRenewalForm(uploaded.path).catch(() => {}); toast.error(instructorComplianceSaveFailureMessage(error, 'record-save')); }
    finally { setSubmitting(false); }
  };

  const activeCourses = useMemo(
    () => courses.filter((item) => item.isActive && item.checkType),
    [courses],
  );
  const course =
    activeCourses.find((item) => item.id === courseId) || activeCourses[0];
  const checkType: InstructorComplianceCheckType =
    course?.checkType || "sp_check";
  const applicableItems = useMemo(
    () =>
      items.filter(
        (item) =>
          item.courseId === course?.id &&
          item.applicableLevels.includes(instructorLevel) &&
          item.applicableCheckTypes.includes(checkType),
      ),
    [checkType, course?.id, instructorLevel, items],
  );

  const sections = useMemo(() => {
    const grouped = new Map<string, typeof applicableItems>();
    applicableItems.forEach((item) =>
      grouped.set(item.section, [...(grouped.get(item.section) || []), item]),
    );
    return [...grouped.entries()];
  }, [applicableItems]);

  useEffect(() => {
    if (!courseId && !initialDraftId && activeCourses[0]?.id) setCourseId(activeCourses[0].id);
  }, [activeCourses, courseId, initialDraftId]);

  useEffect(() => {
    setResults((current) => {
      const next = { ...current };
      applicableItems.forEach((item) => {
        if (!next[item.id]) {
          next[item.id] = {
            itemId: item.id,
            code: item.code,
            title: item.title,
            result: "not_assessed",
            notes: "",
          };
        }
      });
      return next;
    });
  }, [applicableItems]);

  const assessedCount = applicableItems.filter((item) => {
    const result = results[item.id]?.result;
    return Boolean(result && result !== "not_assessed");
  }).length;
  const unsatisfactoryCount = applicableItems.filter(
    (item) => results[item.id]?.result === "unsatisfactory",
  ).length;
  const notAssessedCount = applicableItems.length - assessedCount;
  const requiredIncomplete = canLeaveRequiredItemNotAssessed(checkType)
    ? []
    : applicableItems.filter(
        (item) =>
          item.required &&
          (results[item.id]?.result || "not_assessed") === "not_assessed",
      );
  const assessmentOutcome = deriveInstructorAssessmentOutcome(
    applicableItems.map(
      (item) => results[item.id]?.result || "not_assessed",
    ),
  );
  const projectedCurrency = /^\d{4}-\d{2}-\d{2}$/.test(checkDate)
    ? getInstructorCurrencyAfterCheck(
        checkDate,
        instructorLevel,
        checkType,
        assessmentOutcome,
      )
    : {
        nextSpCheckDue: "select a valid date",
        nextRenewalDue: undefined,
        bfrResetDate: undefined,
      };
  const previousRenewalDue = records
    .filter(
      (record) =>
        record.candidateInstructorId === candidate.id &&
        record.outcome === "satisfactory" &&
        record.status === "completed" &&
        record.nextRenewalDue,
    )
    .map((record) => record.nextRenewalDue as string)
    .sort()
    .slice(-1)[0];

  const setItemResult = (
    itemId: string,
    result: InstructorComplianceItemResult,
  ) => {
    setResults((current) => ({
      ...current,
      [itemId]: { ...current[itemId], result },
    }));
  };

  const setItemNotes = (itemId: string, notes: string) => {
    setResults((current) => ({
      ...current,
      [itemId]: { ...current[itemId], notes },
    }));
  };

  const handleSubmit = async () => {
    if (isDraftSession) { toast.error("Attach this draft to a logged flight before completing it"); return; }
    if (!course) {
      toast.error("The CFI/DCFI compliance form is not available");
      return;
    }
    if (!briefingLesson.trim()) {
      toast.error("Record the examiner-nominated briefing lesson");
      return;
    }
    if (!medicalSighted || !emergencyControlPlanConfirmed) {
      toast.error(
        "Confirm the medical and emergency control plan before completing the check",
      );
      return;
    }
    if (requiredIncomplete.length > 0) {
      toast.error(
        `Complete all required checklist items (${requiredIncomplete.length} remaining)`,
      );
      return;
    }
    if (!logbookEntriesConfirmed) {
      toast.error("Confirm the result was entered in both required logbooks");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(checkDate)) {
      toast.error("Select a valid check date");
      return;
    }
    const today = format(new Date(), "yyyy-MM-dd");
    if (checkDate > today) {
      toast.error("An instructor check cannot be completed with a future date");
      return;
    }
    if (checkType === "renewal" && !renewalForm && !savedAttachment) {
      toast.error("Attach the completed RAAus instructor renewal form");
      return;
    }
    if (
      checkType === "renewal" &&
      unsatisfactoryCount === 0 &&
      !authoritySubmissionConfirmed
    ) {
      toast.error("Confirm the completed renewal was supplied to RAAus");
      return;
    }
    if (checkType !== "sp_check" && unsatisfactoryCount === 0 && flightMinutes < 60) {
      toast.error("A satisfactory RAAus instructor renewal needs at least 60 minutes in flight");
      return;
    }
    if (unsatisfactoryCount > 0 && !developmentPlan.trim()) {
      toast.error(
        "Add a remedial development plan for the below-standard items",
      );
      return;
    }

    let formUpload: { path: string; name: string } | undefined;
    let recordSaved = false;
    let saveStage: InstructorComplianceSaveStage = "record-save";

    try {
      setSubmitting(true);
      if (renewalForm) {
        saveStage = "form-upload";
        formUpload = await uploadRenewalForm(candidate.id, renewalForm);
      }

      const outcome = assessmentOutcome;
      saveStage = "record-save";
      await saveRecord({
        id: savedDraftId,
        courseId: course.id,
        candidateInstructorId: candidate.id,
        examinerCfiId: examiner.id,
        bookingId: flightLog.booking_id,
        flightLogId: flightLog.id,
        checkType,
        instructorLevel,
        checkDate,
        status: outcome === "satisfactory" ? "completed" : "remedial_required",
        outcome,
        groundMinutes,
        flightMinutes,
        briefingLesson: briefingLesson.trim(),
        emergencyControlPlanConfirmed,
        medicalSighted,
        logbookEntriesConfirmed,
        authoritySubmissionConfirmed,
        checklist: applicableItems.map(
          (item) =>
            results[item.id] || {
              itemId: item.id,
              code: item.code,
              title: item.title,
              result: "not_assessed",
              notes: "",
            },
        ),
        strengths: strengths.trim(),
        deficiencies: deficiencies.trim(),
        developmentPlan: developmentPlan.trim(),
        cfiComments: cfiComments.trim(),
        raausFormPath: formUpload?.path || savedAttachment?.path,
        raausFormName: formUpload?.name || savedAttachment?.name,
      });
      recordSaved = true;

      saveStage = "flight-finalise";
      await onCompleted(flightLog.id);
      toast.success(
        outcome === "satisfactory"
          ? "Instructor check completed"
          : "Remedial action recorded",
      );
      onClose();
    } catch (submitError) {
      console.error(
        "Failed to save instructor compliance record:",
        submitError,
      );
      if (!recordSaved && formUpload) {
        try {
          await deleteRenewalForm(formUpload.path);
        } catch (cleanupError) {
          console.error("Failed to clean up unused renewal form:", cleanupError);
        }
      }
      toast.error(instructorComplianceSaveFailureMessage(submitError, saveStage));
      if (recordSaved) onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="overflow-hidden rounded-xl border border-cyan-900/20 bg-white shadow-sm dark:border-cyan-400/20 dark:bg-[#171a21]">
      <header className="bg-gradient-to-r from-slate-950 via-cyan-950 to-slate-900 px-4 py-5 text-white sm:px-6">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-cyan-200">
              <ShieldCheck className="h-4 w-4" /> CFI/DCFI protected record
            </div>
            <h2 className="mt-2 text-xl font-bold">
              {checkType === "renewal"
                ? "Instructor Rating Renewal"
                : "Instructor Standards & Proficiency Check"}
            </h2>
            <p className="mt-1 text-sm text-cyan-100">
              <StudentFileLink studentId={candidate.id} name={candidate.name} /> &middot;{" "}
              {isSenior ? "Senior Instructor" : "Instructor"} &middot;{" "}
              {format(new Date(flightLog.start_time), "d MMM yyyy")}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-cyan-100 hover:bg-white/10"
            aria-label="Close instructor check"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </header>

      {loading ? (
        <div className="flex min-h-72 flex-col items-center justify-center gap-3 p-8 text-gray-600 dark:text-gray-300">
          <Loader2 className="h-8 w-8 animate-spin text-cyan-600" />
          <p className="font-semibold">
            Loading the protected CFI/DCFI checklist...
          </p>
        </div>
      ) : error ? (
        <div className="m-5 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-400/20 dark:bg-red-950/30 dark:text-red-200">
          {error}
        </div>
      ) : (
        <div className="space-y-6 p-4 sm:p-6">
          {!isClubInstructor && <label className="block text-sm font-semibold">External instructor level
            <select value={externalLevel} onChange={event => setExternalLevel(event.target.value as InstructorComplianceLevel)} className="ml-3 rounded border p-2">
              <option value="instructor">Instructor</option><option value="senior_instructor">Senior Instructor</option>
            </select><p className="mt-1 text-xs font-normal text-gray-500">Records the candidate's qualification for this review. Does not grant club staff access.</p>
          </label>}
          {records.some(record => record.status === 'draft' && record.candidateInstructorId === candidate.id && record.examinerCfiId === examiner.id && (!record.flightLogId || record.flightLogId === flightLog.id)) &&
            <label className="block text-sm font-semibold">Saved instructor review draft
              <select value={savedDraftId || ''} onChange={event => { if (event.target.value && window.confirm('Load this saved draft and replace the form contents?')) loadDraft(event.target.value); }} className="ml-3 rounded border p-2">
                <option value="">Choose a saved draft</option>
                {records.filter(record => record.status === 'draft' && record.candidateInstructorId === candidate.id && record.examinerCfiId === examiner.id && (!record.flightLogId || record.flightLogId === flightLog.id)).map(record => <option key={record.id} value={record.id}>{record.checkType === 'renewal' ? 'Renewal' : 'S&P'} — {record.checkDate}</option>)}
              </select>
            </label>}
          {savedAttachment && <p className="text-sm text-gray-600">Saved renewal form: {savedAttachment.name}</p>}
          {isDraftSession && <p className="rounded bg-blue-50 p-3 text-sm text-blue-900">Draft only. After logging the flight, open its Instructor Review and select this saved draft to complete it.</p>}
          <section className="grid gap-4 rounded-lg border border-gray-200 bg-gray-50 p-4 dark:border-[#343943] dark:bg-[#11141a] md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            <label className="block text-sm font-semibold text-gray-800 dark:text-gray-100">
              Review form
              <SearchableSelect
                value={course?.id || ""}
                onChange={(event) => setCourseId(event.target.value)}
                className="mt-2 w-full rounded-md border border-gray-300 bg-white px-3 py-2 font-normal dark:border-[#3b414c] dark:bg-[#171a21]"
              >
                {activeCourses.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </SearchableSelect>
            </label>
            <div className="rounded-md border border-cyan-200 bg-cyan-50 px-3 py-2 text-sm dark:border-cyan-400/20 dark:bg-cyan-500/10">
              <span className="block text-xs font-bold uppercase text-cyan-700 dark:text-cyan-300">
                Selected record type
              </span>
              <span className="mt-1 block font-semibold text-cyan-950 dark:text-cyan-100">
                {checkType === "renewal"
                  ? "Instructor rating renewal"
                  : "Standards & Proficiency check"}
              </span>
            </div>
            <label className="block text-sm font-semibold text-gray-800 dark:text-gray-100">
              Check date
              <input
                type="date"
                value={checkDate}
                onChange={(event) => setCheckDate(event.target.value)}
                className="mt-2 w-full rounded-md border border-gray-300 bg-white px-3 py-2 font-normal dark:border-[#3b414c] dark:bg-[#171a21]"
              />
            </label>
            <label className="block text-sm font-semibold text-gray-800 dark:text-gray-100">
              Ground component
              <div className="mt-2 flex items-center gap-2">
                <input
                  type="number"
                  min="0"
                  step="15"
                  value={groundMinutes}
                  onChange={(event) =>
                    setGroundMinutes(Number(event.target.value))
                  }
                  className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 font-normal dark:border-[#3b414c] dark:bg-[#171a21]"
                />
                <span className="text-xs text-gray-500">min</span>
              </div>
            </label>
            <label className="block text-sm font-semibold text-gray-800 dark:text-gray-100">
              Flight component
              <div className="mt-2 flex items-center gap-2">
                <input
                  type="number"
                  min="0"
                  step="5"
                  value={flightMinutes}
                  readOnly={!isDraftSession}
                  onChange={(event) =>
                    setFlightMinutes(Number(event.target.value))
                  }
                  className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 font-normal dark:border-[#3b414c] dark:bg-[#171a21]"
                />
                <span className="text-xs text-gray-500">min</span>
              </div>
            </label>
          </section>

          <section className="rounded-lg border border-cyan-200 bg-cyan-50 p-4 text-sm text-cyan-950 dark:border-cyan-400/20 dark:bg-cyan-950/20 dark:text-cyan-100">
            <p className="font-semibold">RAAP 7 planning note</p>
            <p className="mt-1 leading-6">
              A renewal is a substantial assessment that may take 3-4 hours
              overall and includes at least one hour in flight. A
              routine S&amp;P remains a genuine competence and standardisation
              check, not a circuit-only review.
            </p>
            <button
              type="button"
              onClick={() => setShowTolerances((value) => !value)}
              className="mt-3 inline-flex items-center gap-1 font-semibold text-cyan-800 dark:text-cyan-200"
            >
              {showTolerances ? (
                <ChevronUp className="h-4 w-4" />
              ) : (
                <ChevronDown className="h-4 w-4" />
              )}{" "}
              RAAP 7 flight tolerances
            </button>
            {showTolerances && (
              <div className="mt-3 grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-3">
                <span>Taxi centreline: +/-1 m</span>
                <span>Heading: +/-10 degrees</span>
                <span>Level flight: +/-150 ft, +/-10 kt</span>
                <span>Climb: -0/+5 kt</span>
                <span>Turns: +/-5 degrees bank</span>
                <span>Steep turn: +/-150 ft, +/-10 degrees</span>
                <span>Final: -0/+5 kt</span>
                <span>Touchdown: +/-60 m</span>
                <span>Landing centreline: +/-2 m</span>
              </div>
            )}
          </section>

          <section className="grid gap-4 md:grid-cols-2">
            <label className="block text-sm font-semibold text-gray-800 dark:text-gray-100 md:col-span-2">
              Examiner-nominated briefing lesson
              <input
                value={briefingLesson}
                onChange={(event) => setBriefingLesson(event.target.value)}
                placeholder="For example: Forced landings"
                className="mt-2 w-full rounded-md border border-gray-300 bg-white px-3 py-2 font-normal dark:border-[#3b414c] dark:bg-[#11141a]"
              />
            </label>
            <label className="flex min-h-12 items-center gap-3 rounded-lg border border-gray-200 px-4 py-3 text-sm font-semibold text-gray-800 dark:border-[#343943] dark:text-gray-100">
              <input
                type="checkbox"
                checked={medicalSighted}
                onChange={(event) => setMedicalSighted(event.target.checked)}
                className="h-5 w-5 rounded border-gray-300 text-cyan-600"
              />
              Current Class 2 or MED003 sighted
            </label>
            <label className="flex min-h-12 items-center gap-3 rounded-lg border border-gray-200 px-4 py-3 text-sm font-semibold text-gray-800 dark:border-[#343943] dark:text-gray-100">
              <input
                type="checkbox"
                checked={emergencyControlPlanConfirmed}
                onChange={(event) =>
                  setEmergencyControlPlanConfirmed(event.target.checked)
                }
                className="h-5 w-5 rounded border-gray-300 text-cyan-600"
              />
              Real-emergency control plan agreed
            </label>
            <label className="flex min-h-12 items-center gap-3 rounded-lg border border-gray-200 px-4 py-3 text-sm font-semibold text-gray-800 dark:border-[#343943] dark:text-gray-100 md:col-span-2">
              <input
                type="checkbox"
                checked={logbookEntriesConfirmed}
                onChange={(event) => setLogbookEntriesConfirmed(event.target.checked)}
                className="h-5 w-5 rounded border-gray-300 text-cyan-600"
              />
              Result entered in both the candidate and CFI/DCFI logbooks
            </label>
          </section>

          <section>
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-gray-900 dark:text-gray-100">
                  CFI/DCFI checklist
                </h3>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  {course?.name} &middot; version {course?.version}
                </p>
                {checkType === "sp_check" && (
                  <p className="mt-1 text-xs font-medium text-gray-600 dark:text-gray-300">
                    Not assessed is neutral. Any Needs attention item requires a redo.
                  </p>
                )}
              </div>
              <div className="rounded-full bg-gray-100 px-3 py-1 text-xs font-bold text-gray-700 dark:bg-[#262b33] dark:text-gray-200">
                {assessedCount}/{applicableItems.length} assessed
              </div>
            </div>

            <div className="space-y-5">
              {sections.map(([section, sectionItems]) => (
                <div
                  key={section}
                  className="overflow-hidden rounded-lg border border-gray-200 dark:border-[#343943]"
                >
                  <div className="border-b border-gray-200 bg-slate-900 px-4 py-3 text-sm font-bold text-white dark:border-[#343943]">
                    {section}
                  </div>
                  <div className="divide-y divide-gray-200 dark:divide-[#343943]">
                    {sectionItems.map((item) => {
                      const result = results[item.id]?.result || "not_assessed";
                      return (
                        <article key={item.id} className="p-4">
                          <div className="flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
                            <div className="min-w-0">
                              <div className="flex items-start gap-2">
                                <span className="mt-0.5 rounded bg-gray-100 px-1.5 py-0.5 text-[11px] font-bold text-gray-600 dark:bg-[#262b33] dark:text-gray-300">
                                  {item.code}
                                </span>
                                <p className="font-semibold leading-6 text-gray-900 dark:text-gray-100">
                                  {item.title}
                                </p>
                              </div>
                              {item.guidance && (
                                <p className="mt-1 text-sm leading-5 text-gray-500 dark:text-gray-400">
                                  {item.guidance}
                                </p>
                              )}
                            </div>
                            <div className="grid shrink-0 grid-cols-3 gap-2">
                              {resultOptions.map((option) => (
                                <button
                                  key={option.value}
                                  type="button"
                                  onClick={() =>
                                    setItemResult(item.id, option.value)
                                  }
                                  className={`min-h-10 rounded-md border px-2 py-2 text-xs font-bold transition ${option.className} ${result === option.value ? "ring-2 ring-cyan-500 ring-offset-1 dark:ring-offset-[#171a21]" : "opacity-65 hover:opacity-100"}`}
                                >
                                  {option.value === "satisfactory" && (
                                    <Check className="mx-auto mb-0.5 h-3.5 w-3.5" />
                                  )}
                                  {option.value === "unsatisfactory" && (
                                    <XCircle className="mx-auto mb-0.5 h-3.5 w-3.5" />
                                  )}
                                  {option.label}
                                </button>
                              ))}
                            </div>
                          </div>
                          {result === "unsatisfactory" && (
                            <textarea
                              value={results[item.id]?.notes || ""}
                              onChange={(event) =>
                                setItemNotes(item.id, event.target.value)
                              }
                              placeholder="Record the observed deficiency and evidence..."
                              rows={2}
                              className="mt-3 w-full rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-950 dark:border-red-400/20 dark:bg-red-950/20 dark:text-red-100"
                            />
                          )}
                        </article>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="grid gap-4 md:grid-cols-2">
            <label className="block text-sm font-semibold text-gray-800 dark:text-gray-100">
              Strengths
              <textarea
                value={strengths}
                onChange={(event) => setStrengths(event.target.value)}
                rows={3}
                className="mt-2 w-full rounded-md border border-gray-300 bg-white px-3 py-2 font-normal dark:border-[#3b414c] dark:bg-[#11141a]"
              />
            </label>
            <label className="block text-sm font-semibold text-gray-800 dark:text-gray-100">
              Deficiencies
              <textarea
                value={deficiencies}
                onChange={(event) => setDeficiencies(event.target.value)}
                rows={3}
                className="mt-2 w-full rounded-md border border-gray-300 bg-white px-3 py-2 font-normal dark:border-[#3b414c] dark:bg-[#11141a]"
              />
            </label>
            <label className="block text-sm font-semibold text-gray-800 dark:text-gray-100">
              Development / remedial plan
              <textarea
                value={developmentPlan}
                onChange={(event) => setDevelopmentPlan(event.target.value)}
                rows={3}
                className="mt-2 w-full rounded-md border border-gray-300 bg-white px-3 py-2 font-normal dark:border-[#3b414c] dark:bg-[#11141a]"
              />
            </label>
            <label className="block text-sm font-semibold text-gray-800 dark:text-gray-100">
              CFI/DCFI comments
              <textarea
                value={cfiComments}
                onChange={(event) => setCfiComments(event.target.value)}
                rows={3}
                className="mt-2 w-full rounded-md border border-gray-300 bg-white px-3 py-2 font-normal dark:border-[#3b414c] dark:bg-[#11141a]"
              />
            </label>
          </section>

          {checkType === "renewal" && (
            <section className="rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-400/30 dark:bg-amber-950/20">
              <label className="block text-sm font-bold text-amber-950 dark:text-amber-100">
                RAAus instructor renewal form{" "}
                <span className="text-red-600">*</span>
                <span className="mt-1 block text-xs font-normal leading-5 text-amber-800 dark:text-amber-200">
                  Attach the completed INS002 or the current replacement form.
                  The renewal cannot be completed without it.
                </span>
                <span className="mt-3 flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-md border-2 border-dashed border-amber-400 bg-white px-4 py-3 dark:bg-[#11141a]">
                  <FileUp className="h-5 w-5" />{" "}
                  {renewalForm?.name || "Choose renewal form"}
                  <input
                    type="file"
                    className="sr-only"
                    onChange={(event) =>
                      setRenewalForm(event.target.files?.[0] || null)
                    }
                  />
                </span>
              </label>
              <label className="mt-4 flex items-start gap-3 rounded-lg border border-amber-300 bg-white px-4 py-3 text-sm font-semibold text-amber-950 dark:border-amber-400/30 dark:bg-[#11141a] dark:text-amber-100">
                <input
                  type="checkbox"
                  checked={authoritySubmissionConfirmed}
                  onChange={(event) =>
                    setAuthoritySubmissionConfirmed(event.target.checked)
                  }
                  className="mt-0.5 h-5 w-5 rounded border-amber-400 text-amber-600"
                />
                <span>
                  Completed renewal supplied to RAAus for processing
                  <span className="mt-1 block text-xs font-normal leading-5 text-amber-800 dark:text-amber-200">
                    Required for a satisfactory result. Attaching it to the CRM alone does not submit it to RAAus.
                  </span>
                </span>
              </label>
            </section>
          )}

          <section
            className={`rounded-lg border p-4 ${unsatisfactoryCount > 0 ? "border-red-200 bg-red-50 dark:border-red-400/20 dark:bg-red-950/20" : "border-emerald-200 bg-emerald-50 dark:border-emerald-400/20 dark:bg-emerald-950/20"}`}
          >
            <div className="flex items-start gap-3">
              {unsatisfactoryCount > 0 ? (
                <AlertTriangle className="mt-0.5 h-5 w-5 text-red-600" />
              ) : (
                <ClipboardCheck className="mt-0.5 h-5 w-5 text-emerald-600" />
              )}
              <div>
                <p className="font-bold text-gray-900 dark:text-gray-100">
                  {unsatisfactoryCount > 0
                    ? "Remedial action required"
                    : canLeaveRequiredItemNotAssessed(checkType)
                      ? "Satisfactory — no items need attention"
                      : "Satisfactory when all required items are assessed"}
                </p>
                <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
                  {canLeaveRequiredItemNotAssessed(checkType) ? (
                    <>
                      {notAssessedCount} not assessed; {unsatisfactoryCount} need
                      {unsatisfactoryCount === 1 ? "s" : ""} attention.
                    </>
                  ) : (
                    <>
                      {requiredIncomplete.length} required item
                      {requiredIncomplete.length === 1 ? "" : "s"} remaining;{" "}
                      {unsatisfactoryCount} below standard.
                    </>
                  )}
                </p>
                {unsatisfactoryCount > 0 ? (
                  <p className="mt-2 text-sm font-semibold text-red-800 dark:text-red-200">
                    The instructor must not conduct instructional duties until a CFI/DCFI reviewer records a satisfactory result.
                  </p>
                ) : (
                  <p className="mt-2 text-sm font-semibold text-emerald-800 dark:text-emerald-200">
                    S&amp;P current to {formatCurrencyDate(projectedCurrency.nextSpCheckDue)}
                    {checkType === "renewal" && (
                      <>; rating current to {formatCurrencyDate(projectedCurrency.nextRenewalDue)}; BFR reset to {formatCurrencyDate(projectedCurrency.bfrResetDate)}</>
                    )}.
                    {checkType === "renewal" && previousRenewalDue && (
                      <span className="mt-1 block text-xs font-normal">
                        RAAus may retain the existing {formatCurrencyDate(previousRenewalDue)} rating anniversary when this renewal falls within its permitted 90-day window; the CRM applies that rule on completion.
                      </span>
                    )}
                  </p>
                )}
              </div>
            </div>
          </section>

          {draftMode && <label className="block rounded-lg border border-cyan-200 bg-cyan-50 p-4 text-sm font-semibold text-cyan-950">
            Attach to logged flight
            <select aria-label="Attach to logged flight" disabled={submitting} value={selectedFlight?.id || ''} onChange={event => {
              const log = attachableFlights.find(item => item.id === event.target.value);
              setSelectedFlight(log);
              if (log) {
                setCheckDate(format(new Date(log.start_time), 'yyyy-MM-dd'));
                setFlightMinutes(Math.round(((log.dual_time || 0) + (log.solo_time || 0)) * 60));
              }
            }} className="mt-2 block w-full rounded border border-cyan-300 bg-white p-2 text-gray-900">
              <option value="">Select a logged flight</option>
              {attachableFlights.map(log => <option key={log.id} value={log.id}>{format(new Date(log.start_time), 'd MMM yyyy, h:mm a')} · {log.aircraft_registration || log.private_aircraft_registration || 'Aircraft'} · {Math.round(((log.dual_time || 0) + (log.solo_time || 0)) * 60)} minutes</option>)}
            </select>
            <span className="mt-2 block font-normal">{attachableFlights.length ? 'The selected flight supplies the check date and flight time. Your assessment and attachment are kept.' : 'No outstanding flights found for this pilot and examiner. Restore the flight from No record needed if it was dismissed.'}</span>
          </label>}
          <div className="flex justify-end"><button type="button" disabled={submitting} onClick={() => void saveDraft()} className="rounded-lg border border-cyan-700 px-4 py-2 font-semibold text-cyan-800 disabled:opacity-50">{submitting ? 'Saving…' : 'Save draft'}</button></div>
          <p className="text-sm text-gray-600 dark:text-gray-300" role="status">
            {isDraftSession
              ? 'Select a logged flight above to enable submission.'
              : requiredIncomplete.length > 0
                ? `Submission is unavailable: ${requiredIncomplete.length} required criteria still need assessment.`
                : `Ready to submit against the logged flight on ${format(new Date(flightLog.start_time), 'd MMM yyyy')} (${flightMinutes} flight minutes). The form will check your confirmations when you submit.`}
          </p>
          <footer className="flex flex-col-reverse gap-3 border-t border-gray-200 pt-5 dark:border-[#343943] sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onClose}
              className="min-h-11 rounded-md border border-gray-300 px-5 py-2 text-sm font-semibold text-gray-700 dark:border-[#3b414c] dark:text-gray-200"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={submitting || isDraftSession || requiredIncomplete.length > 0}
              onClick={handleSubmit}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-cyan-700 px-5 py-2 text-sm font-bold text-white transition hover:bg-cyan-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ShieldCheck className="h-4 w-4" />
              )}
              {submitting
                ? "Saving protected record..."
                : checkType === "renewal"
                  ? "Complete instructor renewal"
                  : "Complete S&P check"}
            </button>
          </footer>
        </div>
      )}
    </div>
  );
};
