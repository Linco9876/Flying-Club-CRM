import { loadFlightTestsForExport } from '../../utils/flightTestExportData';
import { buildFlightTestPdf } from '../../utils/flightTestPdf';
import { isRaausFlightTest, recentRpcRetest } from '../../utils/rpcReviewWorkflow';
import { RpcRetestOffer } from '../Training/RpcRetestOffer';
import { useSearchParams } from 'react-router-dom';
import { SearchableSelect } from '../common/SearchableSelect';
import React, { useEffect, useMemo, useState } from "react";
import {
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  ExternalLink,
  FileText,
  Loader2,
  Pencil,
  Plus,
  ShieldCheck,
  UserCheck,
  X,
} from "lucide-react";
import { format, parseISO } from "date-fns";
import toast from "react-hot-toast";
import { useAuth } from "../../context/AuthContext";
import {
  useFlightReviews,
  type FlightReviewStatus,
} from "../../hooks/useFlightReviews";
import { useUsers } from "../../hooks/useUsers";
import { useTrainingSettings } from "../../hooks/useTrainingSettings";
import { hasAnyRole } from "../../utils/rbac";
import { userCanConductReview } from "../../utils/reviewerRoleRules";
import { FORMAL_REVIEW_FINDINGS_LABEL } from "../../utils/flightReviewFindings";
import { PortalSectionLoader } from "../Layout/PortalSectionLoader";
import { FlightReviewRecordEditor } from "../Training/FlightReviewWorkspace";

interface FlightReviewsTabProps {
  studentId: string;
  studentName: string;
}

const statusLabel: Record<FlightReviewStatus, string> = {
  draft: "Draft",
  in_progress: "In progress",
  further_training_required: "Further training required",
  completed: "Completed",
  cancelled: "Cancelled",
};
const statusClass: Record<FlightReviewStatus, string> = {
  draft: "bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-100",
  in_progress:
    "bg-blue-100 text-blue-800 dark:bg-blue-500/15 dark:text-blue-200",
  further_training_required:
    "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200",
  completed:
    "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200",
  cancelled: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-200",
};
const inputClass =
  "mt-1 min-h-11 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-950 shadow-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200 dark:border-[#39414d] dark:bg-[#11141a] dark:text-gray-100 dark:focus:ring-blue-500/25";

export const FlightReviewsTab: React.FC<FlightReviewsTabProps> = ({
  studentId,
  studentName,
}) => {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedReviewId = searchParams.get("reviewId");
  const { users } = useUsers();
  const { settings: trainingSettings } = useTrainingSettings();
  const reviews = useFlightReviews({ candidateId: studentId });
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(requestedReviewId);
  useEffect(() => {
    setSelectedRecordId(requestedReviewId);
    setExpandedId(requestedReviewId);
  }, [requestedReviewId]);
  const closeReview = () => {
    setSelectedRecordId(null);
    setExpandedId(null);
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete("reviewId");
      return next;
    }, { replace: true });
  };
  const [startOpen, setStartOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startForm, setStartForm] = useState({
    templateId: "",
    reviewerUserId: user?.id || "",
    reviewDate: new Date().toISOString().slice(0, 10),
    examinerMode: "internal" as "internal" | "external",
    externalName: "",
    externalIdentifier: "",
    externalOrganisation: "",
    candidateObjectives: "",
  });
  const [acknowledgingId, setAcknowledgingId] = useState<string | null>(null);
  const isCandidate = user?.id === studentId;
  const isStaff = hasAnyRole(user, [
    "admin",
    "instructor",
    "senior_instructor",
    "cfi",
  ]);

  const selectedTemplate = reviews.templates.find(
    (template) => template.id === startForm.templateId,
  );
  const recentAttempt = isRaausFlightTest(selectedTemplate?.configuration.review_type)
    ? recentRpcRetest(reviews.records, studentId, format(new Date(), 'yyyy-MM-dd'), undefined, selectedTemplate?.configuration.review_type) : undefined;
  const offeredRetest = recentAttempt && userCanConductReview(user, recentAttempt.templateSnapshot.review_configuration?.allowed_reviewer_roles) ? recentAttempt : undefined;
  const continueRetest = async () => {
    if (!offeredRetest) return;
    setStarting(true);
    try { const id = await reviews.startRetest(offeredRetest.id); setStartOpen(false); setSelectedRecordId(id); }
    catch (error) { toast.error((error as { message?: string })?.message || 'Could not start partial retest'); }
    finally { setStarting(false); }
  };
  const eligibleReviewers = useMemo(() => {
    if (!selectedTemplate) return [];
    const allowedRoles = new Set(
      selectedTemplate.configuration.allowed_reviewer_roles,
    );
    return users
      .filter((candidate) => candidate.isActive !== false)
      .filter((candidate) => userCanConductReview(candidate, [...allowedRoles]))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [selectedTemplate, users]);

  const selectedRecord = reviews.records.find(
    (record) => record.id === selectedRecordId,
  );

  const openStartForm = () => {
    setStartForm({
      templateId: "",
      reviewerUserId: user?.id || "",
      reviewDate: new Date().toISOString().slice(0, 10),
      examinerMode: "internal",
      externalName: "",
      externalIdentifier: "",
      externalOrganisation: "",
      candidateObjectives: "",
    });
    setStartOpen(true);
  };

  const beginReview = async () => {
    if (!startForm.templateId) {
      toast.error("Select a review or test form");
      return;
    }
    if (startForm.examinerMode === "internal" && !startForm.reviewerUserId) {
      toast.error("Select an authorised reviewer");
      return;
    }
    if (
      startForm.examinerMode === "internal" &&
      !eligibleReviewers.some(reviewer => reviewer.id === startForm.reviewerUserId)
    ) {
      toast.error("The selected user no longer holds an authorised CRM reviewer role");
      return;
    }
    if (
      startForm.examinerMode === "external" &&
      !startForm.externalName.trim()
    ) {
      toast.error("Enter the external examiner name");
      return;
    }
    if (
      startForm.examinerMode === "external" &&
      !userCanConductReview(user, selectedTemplate?.configuration.allowed_reviewer_roles)
    ) {
      toast.error("Your CRM role is not authorised to verify this external examiner record");
      return;
    }
    setStarting(true);
    try {
      const record = await reviews.startReview({
        templateId: startForm.templateId,
        candidateId: studentId,
        reviewerUserId:
          startForm.examinerMode === "internal"
            ? startForm.reviewerUserId
            : user?.id,
        externalExaminerName:
          startForm.examinerMode === "external"
            ? startForm.externalName
            : undefined,
        externalExaminerIdentifier:
          startForm.examinerMode === "external"
            ? startForm.externalIdentifier
            : undefined,
        externalExaminerOrganisation:
          startForm.examinerMode === "external"
            ? startForm.externalOrganisation
            : undefined,
        reviewDate: startForm.reviewDate,
        candidateObjectives: startForm.candidateObjectives,
      });
      setStartOpen(false);
      if (userCanConductReview(user, selectedTemplate?.configuration.allowed_reviewer_roles)) {
        setSelectedRecordId(record.id);
        toast.success("Review started in this Pilot File");
      } else {
        toast.success("Review created and assigned to the authorised reviewer");
      }
    } catch (error) {
      console.error("Failed to start review:", error);
      toast.error(
        error instanceof Error ? error.message : "Failed to start review",
      );
    } finally {
      setStarting(false);
    }
  };

  const sortedRecords = useMemo(
    () =>
      reviews.records
        .filter((record) => record.status !== "cancelled")
        .sort((a, b) => b.reviewDate.localeCompare(a.reviewDate)),
    [reviews.records],
  );

  const acknowledge = async (recordId: string) => {
    if (!user || !isCandidate) return;
    setAcknowledgingId(recordId);
    try {
      await reviews.updateReview(recordId, {
        candidateAck: true,
        candidateAckName: user.name || studentName,
        candidateAckAt: new Date().toISOString(),
      });
      toast.success("Review acknowledged");
    } catch (error) {
      console.error("Failed to acknowledge flight review:", error);
      toast.error(
        error instanceof Error ? error.message : "Failed to acknowledge review",
      );
    } finally {
      setAcknowledgingId(null);
    }
  };

  const openAttachment = async (path: string) => {
    try {
      const url = await reviews.createAttachmentUrl(path);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (error) {
      console.error("Failed to open flight review evidence:", error);
      toast.error("Failed to open evidence");
    }
  };

  const renderStartModal = () => (
    <div className="fixed inset-0 z-[90] flex items-center justify-center overflow-y-auto bg-black/55 p-3 backdrop-blur-sm">
      <div className="w-full max-w-2xl overflow-hidden rounded-xl bg-white shadow-2xl dark:bg-[#171a21]">
        <header className="flex items-start justify-between gap-3 bg-gradient-to-r from-slate-950 via-blue-950 to-slate-900 px-5 py-5 text-white">
          <div>
            <p className="text-xs font-bold uppercase text-blue-200">
              New Pilot File record
            </p>
            <h2 className="mt-1 text-xl font-bold">
              Start a review or test for {studentName}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setStartOpen(false)}
            className="rounded-lg p-2 hover:bg-white/10"
            title="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </header>
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <label className="sm:col-span-2 text-sm font-medium text-gray-700 dark:text-gray-200">
            Review or test form
            <SearchableSelect
              aria-label="Review or test form"
              value={startForm.templateId}
              onChange={(event) =>
                setStartForm((current) => ({
                  ...current,
                  templateId: event.target.value,
                  reviewerUserId: "",
                }))
              }
              className={inputClass}
            >
              <option value="">Select form</option>
              {reviews.templates
                .filter((template) => template.status === "published")
                .map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.title}
                  </option>
                ))}
            </SearchableSelect>
          </label>
          {offeredRetest && <div className="sm:col-span-2"><RpcRetestOffer reviewType={offeredRetest.reviewType} previousDate={offeredRetest.reviewDate} originalDate={reviews.records.find(item => item.id === offeredRetest.retestRootId)?.reviewDate || offeredRetest.reviewDate} busy={starting} onContinue={() => void continueRetest()} onFull={() => void beginReview()} /></div>}
          {!isRaausFlightTest(selectedTemplate?.configuration.review_type) && (
          <label className="text-sm font-medium text-gray-700 dark:text-gray-200">
            Review date
            <input
              type="date"
              value={startForm.reviewDate}
              onChange={(event) =>
                setStartForm((current) => ({
                  ...current,
                  reviewDate: event.target.value,
                }))
              }
              className={inputClass}
            />
          </label>
          )}
          <label className="text-sm font-medium text-gray-700 dark:text-gray-200">
            Examiner source
            <SearchableSelect
              value={startForm.examinerMode}
              onChange={(event) =>
                setStartForm((current) => ({
                  ...current,
                  examinerMode: event.target.value as "internal" | "external",
                }))
              }
              className={inputClass}
            >
              <option value="internal">CRM reviewer</option>
              <option value="external">External examiner</option>
            </SearchableSelect>
          </label>
          {startForm.examinerMode === "internal" ? (
            <label className="sm:col-span-2 text-sm font-medium text-gray-700 dark:text-gray-200">
              Authorised reviewer
              <SearchableSelect
                aria-label="Authorised reviewer"
                value={startForm.reviewerUserId}
                onChange={(event) =>
                  setStartForm((current) => ({
                    ...current,
                    reviewerUserId: event.target.value,
                  }))
                }
                className={inputClass}
              >
                <option value="">Select reviewer</option>
                {eligibleReviewers.map((reviewer) => (
                  <option key={reviewer.id} value={reviewer.id}>
                    {reviewer.name}
                  </option>
                ))}
              </SearchableSelect>
              {selectedTemplate && eligibleReviewers.length === 0 && (
                <span className="mt-1 block text-xs text-red-600">
                  No active user holds one of this form's authorised reviewer
                  roles.
                </span>
              )}
            </label>
          ) : (
            <>
              <label className="sm:col-span-2 text-sm font-medium text-gray-700 dark:text-gray-200">
                External examiner name
                <input
                  value={startForm.externalName}
                  onChange={(event) =>
                    setStartForm((current) => ({
                      ...current,
                      externalName: event.target.value,
                    }))
                  }
                  className={inputClass}
                />
              </label>
              <label className="text-sm font-medium text-gray-700 dark:text-gray-200">
                ARN, RAAus member number or authority
                <input
                  value={startForm.externalIdentifier}
                  onChange={(event) =>
                    setStartForm((current) => ({
                      ...current,
                      externalIdentifier: event.target.value,
                    }))
                  }
                  className={inputClass}
                />
              </label>
              <label className="text-sm font-medium text-gray-700 dark:text-gray-200">
                Organisation
                <input
                  value={startForm.externalOrganisation}
                  onChange={(event) =>
                    setStartForm((current) => ({
                      ...current,
                      externalOrganisation: event.target.value,
                    }))
                  }
                  className={inputClass}
                />
              </label>
            </>
          )}
          <label className="sm:col-span-2 text-sm font-medium text-gray-700 dark:text-gray-200">
            Candidate objectives and planned flying
            <textarea
              rows={3}
              value={startForm.candidateObjectives}
              onChange={(event) =>
                setStartForm((current) => ({
                  ...current,
                  candidateObjectives: event.target.value,
                }))
              }
              className={inputClass}
            />
          </label>
        </div>
        <footer className="flex justify-end gap-3 border-t border-gray-200 p-4 dark:border-[#2c3440]">
          <button
            type="button"
            onClick={() => setStartOpen(false)}
            className="min-h-11 rounded-lg border border-gray-300 px-4 py-2 text-sm font-bold dark:border-[#39414d]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void beginReview()}
            disabled={starting}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-60"
          >
            {starting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <UserCheck className="h-4 w-4" />
            )}
            {offeredRetest ? "Start a full test" : "Start review"}
          </button>
        </footer>
      </div>
    </div>
  );

  if (reviews.loading) {
    return (
      <PortalSectionLoader
        message="Loading reviews and tests"
        detail="Preparing outcomes, evidence and currency information..."
      />
    );
  }

  if (reviews.error) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
        {reviews.error}
      </div>
    );
  }

  if (sortedRecords.length === 0) {
    return (
      <div className="space-y-4">
        <header className="rounded-2xl border border-gray-200 bg-white p-5 text-gray-900 shadow-sm dark:border-slate-700 dark:bg-slate-900 dark:text-white">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <div className="flex items-center gap-2 text-xs font-bold uppercase text-blue-700 dark:text-blue-300">
                <ShieldCheck className="h-4 w-4" />
                Currency and checking history
              </div>
              <h2 className="mt-2 text-xl font-bold">
                Flight Reviews &amp; Tests
              </h2>
              <p className="mt-1 text-sm text-gray-500 dark:text-slate-400">
                Review outcomes, assessment evidence and acknowledgements for{" "}
                {studentName}.
              </p>
            </div>
            {isStaff && (
              <button
                type="button"
                onClick={openStartForm}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-500"
              >
                <Plus className="h-4 w-4" />
                Start review or test
              </button>
            )}
          </div>
        </header>
        <div className="rounded-xl border border-gray-200 bg-white p-10 text-center shadow-sm dark:border-[#2c3440] dark:bg-[#171a21]">
          <ClipboardCheck className="mx-auto h-9 w-9 text-gray-400" />
          <h2 className="mt-3 text-lg font-bold text-gray-950 dark:text-gray-100">
            No reviews or tests recorded
          </h2>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            Completed forms will remain here as part of this member's Pilot
            File.
          </p>
        </div>
        {startOpen && renderStartModal()}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <header className="rounded-2xl border border-gray-200 bg-white p-5 text-gray-900 shadow-sm dark:border-slate-700 dark:bg-slate-900 dark:text-white">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold uppercase text-blue-700 dark:text-blue-300">
              <ShieldCheck className="h-4 w-4" />
              Currency and checking history
            </div>
            <h2 className="mt-2 text-xl font-bold">
              Flight Reviews &amp; Tests
            </h2>
            <p className="mt-1 text-sm text-gray-500 dark:text-slate-400">
              Review outcomes, assessment evidence and acknowledgements for{" "}
              {studentName}.
            </p>
          </div>
          {isStaff && (
            <button
              type="button"
              onClick={openStartForm}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-500"
            >
              <Plus className="h-4 w-4" />
              Start review or test
            </button>
          )}
        </div>
      </header>

      {sortedRecords.map((record) => {
        const expanded = expandedId === record.id;
        const reviewer =
          record.externalExaminerName ||
          users.find((item) => item.id === record.reviewerUserId)?.name ||
          "Reviewer not recorded";
        const items = reviews.itemsByRecord.get(record.id) || [];
        const attachments = reviews.attachmentsByRecord.get(record.id) || [];
        const flightComments = reviews.flightCommentsByRecord.get(record.id) || "";
        const required = items.filter((item) => item.required);
        const satisfactory = required.filter(
          (item) => item.result === "satisfactory",
        ).length;
        const acknowledgementRequired = Boolean(
          record.templateSnapshot.review_configuration?.candidate_ack_required,
        );
        return (
          <article
            key={record.id}
            className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-[#2c3440] dark:bg-[#171a21]"
          >
            <button
              type="button"
              onClick={() => setExpandedId(expanded ? null : record.id)}
              aria-expanded={expanded}
              className="flex w-full flex-col gap-3 p-4 text-left hover:bg-gray-50 dark:hover:bg-[#1d222b] sm:flex-row sm:items-center sm:justify-between sm:p-5"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-bold text-gray-950 dark:text-gray-100">
                    {record.templateSnapshot.title || record.reviewType}
                  </h3>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-bold ${statusClass[record.status]}`}
                  >
                    {statusLabel[record.status]}
                  </span>
                </div>
                <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
                  {isRaausFlightTest(record.reviewType) && !record.flightLogId ? "Flight not attached" : format(parseISO(record.reviewDate), "d MMM yyyy")} |{" "}
                  {reviewer}
                </p>
                <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                  {record.retestOfId ? "Retest · " : ""}{satisfactory}/{required.length} required items satisfactory
                  {record.nextReviewDue
                    ? ` | Next due ${format(parseISO(record.nextReviewDue), "d MMM yyyy")}`
                    : ""}
                </p>
              </div>
              <div className="flex items-center gap-2 text-sm font-bold text-blue-700 dark:text-blue-200">
                {expanded ? "Hide details" : "View details"}
                {expanded ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </div>
            </button>

            {isRaausFlightTest(record.reviewType) && <div className="flex justify-end border-t border-gray-200 px-4 py-2">
              <button type="button" disabled={starting} className="min-h-11 rounded-lg border border-blue-200 px-4 py-2 text-sm font-semibold text-blue-700 disabled:opacity-50" onClick={async () => {
                setStarting(true);
                try {
                  const entry = (await loadFlightTestsForExport([record.id])).get(record.id)!;
                  const saved = entry.record;
                  const bytes = await buildFlightTestPdf({ title: saved.template_snapshot?.title || 'Flight test', candidate: studentName, reviewer, date: saved.review_date, status: saved.status, registration: saved.registration, flightMinutes: saved.flight_minutes, recordId: saved.id, previousId: saved.retest_of_id,
                    comments: [{title:'Candidate objectives',text:saved.candidate_objectives || ''},{title:'Flight comments / debrief',text:saved.flight_comments || ''},{title:'Findings',text:saved.reviewer_summary || ''},{title:'Further training / follow-up',text:saved.remedial_plan || ''},{title:'Duration override reason',text:saved.minimums_override_reason || ''}],
                    items: entry.items.map(item => ({code:item.code,title:item.title,result:item.result,notes:item.notes || '',carriedFromItemId:item.carried_from_item_id})),
                    signature:saved.reviewer_sign_name,signedAt:saved.reviewer_sign_at,acknowledgement:saved.candidate_ack ? `${saved.candidate_ack_name || studentName} | ${saved.candidate_ack_at || ''}` : undefined });
                  const url = URL.createObjectURL(new Blob([Uint8Array.from(bytes).buffer], {type:'application/pdf'}));
                  const link = document.createElement('a'); link.href=url; link.download=`${studentName.replace(/[^a-z0-9-]/gi,'-')}-flight-test-${saved.review_date}.pdf`;
                  document.body.appendChild(link); link.click(); window.setTimeout(() => {link.remove();URL.revokeObjectURL(url);},1000);
                } catch (error) { toast.error(error instanceof Error ? error.message : 'Could not export the complete test'); }
                finally { setStarting(false); }
              }}>Download test PDF</button>
            </div>}

            {isStaff && record.status !== "cancelled" && userCanConductReview(
              user,
              record.templateSnapshot.review_configuration?.allowed_reviewer_roles,
            ) && (
              <div className="flex flex-wrap justify-end gap-2 border-t border-gray-200 p-4 dark:border-[#2c3440]">
                {isRaausFlightTest(record.reviewType) && record.status === 'further_training_required' && (
                  <button type="button" disabled={starting} onClick={async () => {
                    setStarting(true);
                    try { const id = await reviews.startRetest(record.id); setSelectedRecordId(id); }
                    catch (error) { toast.error(error instanceof Error ? error.message : (error as { message?: string })?.message || 'Could not start retest'); }
                    finally { setStarting(false); }
                  }} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-blue-300 px-4 py-2 text-sm font-bold text-blue-700 dark:text-blue-200">Start partial retest</button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedRecordId(record.id)}
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-500"
                >
                  <Pencil className="h-4 w-4" />
                  Open review form
                </button>
                {['completed', 'further_training_required'].includes(record.status) && !record.candidateAck && acknowledgementRequired && (
                  <button type="button" disabled={starting} onClick={async () => {
                    setStarting(true);
                    try {
                      const result = await reviews.sendAcknowledgement(record.id);
                      toast.success(result?.duplicateSuppressed ? 'An acknowledgement email has already been requested for this record' : result?.skipped ? 'This record no longer needs acknowledgement' : 'Acknowledgement email sent');
                    } catch (error) { toast.error(error instanceof Error ? error.message : 'Could not send acknowledgement email'); }
                    finally { setStarting(false); }
                  }} className="rounded-lg border border-blue-300 px-4 py-2 text-sm font-bold text-blue-700 dark:text-blue-200">Send acknowledgement email</button>
                )}
              </div>
            )}

            {expanded && (
              <div className="space-y-5 border-t border-gray-200 p-4 dark:border-[#2c3440] sm:p-5">
                <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                  <div>
                    <dt className="text-xs font-bold uppercase text-gray-500">
                      Authority
                    </dt>
                    <dd className="mt-1 font-semibold text-gray-950 dark:text-gray-100">
                      {record.authority.toUpperCase()}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-bold uppercase text-gray-500">
                      Aircraft
                    </dt>
                    <dd className="mt-1 font-semibold text-gray-950 dark:text-gray-100">
                      {[record.registration, record.aircraftType]
                        .filter(Boolean)
                        .join(" ") || "Not recorded"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-bold uppercase text-gray-500">
                      Ground
                    </dt>
                    <dd className="mt-1 font-semibold text-gray-950 dark:text-gray-100">
                      {record.groundMinutes} minutes
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-bold uppercase text-gray-500">
                      Flight
                    </dt>
                    <dd className="mt-1 font-semibold text-gray-950 dark:text-gray-100">
                      {record.flightMinutes} minutes
                    </dd>
                  </div>
                </dl>

                {(flightComments ||
                  record.candidateObjectives ||
                  record.reviewerSummary ||
                  record.remedialPlan) && (
                  <section className="grid gap-3 lg:grid-cols-2">
                    {flightComments && (
                      <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 dark:border-blue-500/25 dark:bg-blue-500/10">
                        <h4 className="text-xs font-bold uppercase text-blue-700 dark:text-blue-200">
                          Flight comments
                        </h4>
                        <p className="mt-2 whitespace-pre-wrap break-words text-base leading-7 sm:text-sm sm:leading-6 text-gray-800 dark:text-gray-100">
                          {flightComments}
                        </p>
                      </div>
                    )}
                    {record.candidateObjectives && (
                      <div className="rounded-lg bg-gray-50 p-3 dark:bg-[#11141a]">
                        <h4 className="text-xs font-bold uppercase text-gray-500">
                          Objectives
                        </h4>
                        <p className="mt-2 whitespace-pre-wrap break-words text-base leading-7 sm:text-sm sm:leading-6 text-gray-700 dark:text-gray-200">
                          {record.candidateObjectives}
                        </p>
                      </div>
                    )}
                    {record.reviewerSummary && (
                      <div className="rounded-lg bg-gray-50 p-3 dark:bg-[#11141a]">
                        <h4 className="text-xs font-bold uppercase text-gray-500">
                          {FORMAL_REVIEW_FINDINGS_LABEL}
                        </h4>
                        <p className="mt-2 whitespace-pre-wrap break-words text-base leading-7 sm:text-sm sm:leading-6 text-gray-700 dark:text-gray-200">
                          {record.reviewerSummary}
                        </p>
                      </div>
                    )}
                    {record.remedialPlan && (
                      <div className="rounded-lg bg-amber-50 p-3 dark:bg-amber-500/10">
                        <h4 className="text-xs font-bold uppercase text-amber-800 dark:text-amber-200">
                          Further training plan
                        </h4>
                        <p className="mt-2 whitespace-pre-wrap break-words text-base leading-7 sm:text-sm sm:leading-6 text-amber-900 dark:text-amber-100">
                          {record.remedialPlan}
                        </p>
                      </div>
                    )}
                  </section>
                )}

                <section>
                  <h4 className="font-bold text-gray-950 dark:text-gray-100">
                    Assessment checklist
                  </h4>
                  <div className="mt-3 grid gap-2 lg:grid-cols-2">
                    {items.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-lg border border-gray-200 p-3 dark:border-[#343b46]"
                      >
                        <div className="flex flex-col items-start gap-2 sm:flex-row sm:justify-between sm:gap-3">
                          <div>
                            <p className="text-xs font-bold uppercase text-gray-500">
                              {item.code} | {item.section}
                            </p>
                            <p className="mt-1 text-base leading-6 font-semibold sm:text-sm text-gray-950 dark:text-gray-100">
                              {item.title}
                            </p>
                          </div>
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-bold ${item.result === "satisfactory" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200" : item.result === "further_training" ? "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200" : "bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-100"}`}
                          >
                            {item.result.replaceAll("_", " ")}
                          </span>
                        </div>
                        {item.notes && (
                          <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">
                            {item.notes}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </section>

                {attachments.length > 0 && (
                  <section>
                    <h4 className="font-bold text-gray-950 dark:text-gray-100">
                      Evidence
                    </h4>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {attachments.map((attachment) => (
                        <button
                          key={attachment.id}
                          type="button"
                          onClick={() =>
                            void openAttachment(attachment.filePath)
                          }
                          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-gray-300 px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 dark:border-[#39414d] dark:text-gray-200 dark:hover:bg-[#11141a]"
                        >
                          <FileText className="h-4 w-4" />
                          {attachment.fileName}
                          <ExternalLink className="h-3.5 w-3.5" />
                        </button>
                      ))}
                    </div>
                  </section>
                )}

                <div className="flex flex-col gap-3 rounded-lg border border-blue-200 bg-blue-50 p-4 dark:border-blue-500/30 dark:bg-blue-500/10 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-3">
                    {record.candidateAck ? (
                      <CheckCircle2 className="mt-0.5 h-5 w-5 text-emerald-600" />
                    ) : (
                      <CalendarClock className="mt-0.5 h-5 w-5 text-blue-600" />
                    )}
                    <div>
                      <p className="font-bold text-gray-950 dark:text-gray-100">
                        {record.candidateAck
                          ? "Candidate acknowledged"
                          : acknowledgementRequired
                            ? "Candidate acknowledgement required"
                            : "Acknowledgement optional"}
                      </p>
                      {record.candidateAckAt && (
                        <p className="mt-1 text-xs text-gray-600 dark:text-gray-300">
                          {record.candidateAckName} |{" "}
                          {format(
                            parseISO(record.candidateAckAt),
                            "d MMM yyyy, h:mm a",
                          )}
                        </p>
                      )}
                    </div>
                  </div>
                  {isCandidate &&
                    ["completed", "further_training_required"].includes(record.status) &&
                    !record.candidateAck &&
                    acknowledgementRequired && (
                      <button
                        type="button"
                        onClick={() => void acknowledge(record.id)}
                        disabled={acknowledgingId === record.id}
                        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-60"
                      >
                        {acknowledgingId === record.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <ClipboardCheck className="h-4 w-4" />
                        )}
                        Acknowledge review
                      </button>
                    )}
                </div>
              </div>
            )}
          </article>
        );
      })}
      {startOpen && renderStartModal()}
      {selectedRecord && user && userCanConductReview(
        user,
        selectedRecord.templateSnapshot.review_configuration?.allowed_reviewer_roles,
      ) && (
        <FlightReviewRecordEditor
          key={selectedRecord.id}
          record={selectedRecord}
          previousRecord={reviews.records.find(item => item.id === selectedRecord.retestOfId)}
          previousItems={selectedRecord.retestOfId ? reviews.itemsByRecord.get(selectedRecord.retestOfId) : undefined}
          originalTestDate={reviews.records.find(item => item.id === (selectedRecord.retestRootId || selectedRecord.retestOfId))?.reviewDate}
          items={reviews.itemsByRecord.get(selectedRecord.id) || []}
          attachments={reviews.attachmentsByRecord.get(selectedRecord.id) || []}
          candidateName={studentName}
          reviewerName={
            selectedRecord.externalExaminerName ||
            users.find((item) => item.id === selectedRecord.reviewerUserId)
              ?.name ||
            user.name ||
            "Reviewer"
          }
          currentUserId={user.id}
          flightComments={reviews.flightCommentsByRecord.get(selectedRecord.id)}
          endorsementOptions={trainingSettings.endorsementTypes}
          onClose={closeReview}
          onChangeForm={async () => {
            await reviews.updateReview(selectedRecord.id, {
              status: "cancelled",
              updatedBy: user.id,
            });
            closeReview();
            openStartForm();
          }}
          onUpdateRecord={reviews.updateReview}
          onUpdateItem={reviews.updateItem}
          onUploadAttachment={reviews.uploadAttachment}
          onCreateAttachmentUrl={reviews.createAttachmentUrl}
        />
      )}
    </div>
  );
};
