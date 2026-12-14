import { loadBatchedQuery } from '../../utils/trainingRecordQueries';
import { useCredentialReminders } from '../../hooks/useCredentialReminders';
import { medicalReminderKey } from '../../utils/credentialReminders';
import React, { useEffect, useRef, useState } from "react";
import { Plus, FileText, Loader2, X, ChevronDown } from "lucide-react";
import toast from "react-hot-toast";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../context/AuthContext";
import { useTrainingSettings } from "../../hooks/useTrainingSettings";
import {
  MEDICALS_UPDATED,
  useMedicalRecords,
} from "../../hooks/useMedicalRecords";
import {
  medicalRecordCurrency,
  medicalEntryRequirements,
  defaultMedicalOperations,
  type MedicalRecord,
} from "../../utils/medicalRecords";
import { studentDocumentValidationError } from "../../utils/studentDocumentUpload";

type Draft = Partial<MedicalRecord> & {
  user_id: string;
  request_id?: string;
  replaces_id?: string;
  replaces_updated_at?: string;
};
const inputClass =
  "mt-1 w-full rounded-lg border border-slate-300 bg-white p-2 text-sm text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100";
export function MedicalRecordsPanel({
  userId,
  dateOfBirth,
  canEdit = true,
}: {
  userId: string;
  dateOfBirth?: Date;
  canEdit?: boolean;
}) {
  const { user } = useAuth();
  const reminders = useCredentialReminders(user?.id);
  const {
    settings,
    loading: settingsLoading,
    error: settingsError,
  } = useTrainingSettings();
  const { records, loading, error } = useMedicalRecords(userId);
  const roles = user?.roles?.length ? user.roles : [user?.role];
  const isAdmin = roles.includes("admin");
  const staff = roles.some((role) =>
    ["admin", "cfi", "senior_instructor", "instructor"].includes(role || ""),
  );
  const [documents, setDocuments] = useState<
    Array<{ id: string; display_name: string }>
  >([]);
  const canOpenEvidence = (id?: string | null) => documents.some((document) => document.id === id);
  useEffect(() => {
    let cancelled = false;
    void supabase
      .from("student_documents")
      .select("id,display_name")
      .eq("student_id", userId)
      .then(({ data }) => {
        if (!cancelled) setDocuments(data || []);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [proof, setProof] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [reviewing, setReviewing] = useState(false);
  const [history, setHistory] = useState(false);
  const [audit, setAudit] = useState<Array<{
    id: string;
    action: string;
    created_at: string;
    before_record: Partial<MedicalRecord> | null;
    after_record: Partial<MedicalRecord>;
    actor_name?: string;
  }> | null>(null);
  const current = records.filter(
    (record) => !["superseded", "withdrawn"].includes(record.status),
  );
  const previous = records.filter((r) =>
    ["superseded", "withdrawn"].includes(r.status),
  );
  const shown = history ? previous : current;
  const duplicate =
    draft && !draft.id && !draft.replaces_id
      ? current.find((r) => r.type_id === draft.type_id)
      : undefined;
  const original = records.find(
    (r) => r.id === (draft?.id || draft?.replaces_id),
  );
  const type = settings.medicalTypes.find((item) => item.id === draft?.type_id);
  const requirements = medicalEntryRequirements(
    type ||
      (draft
        ? {
            validityMode: draft.validity_mode || "expiry_date",
            validUntilAge: draft.valid_until_age,
          }
        : undefined),
    dateOfBirth,
  );
  const missingEvidence = requirements.documentRequired && !proof && !draft?.document_id;
  const documentRequired = requirements.documentRequired && !isAdmin;
  const saveIncomplete = isAdmin && Boolean(draft?.type_id) && draft?.status === "active" &&
    !draft.id && !draft.replaces_id && requirements.missingDateOfBirth;
  const set = (field: string, value: unknown) =>
    setDraft((previous) =>
      previous ? { ...previous, [field]: value } : previous,
    );
  const start = (record?: MedicalRecord, renew = false) => {
    setProof(null);
    setReviewing(false);
    setDraft(
      record
        ? {
            ...record,
            request_id: crypto.randomUUID(),
            ...(renew
              ? {
                  id: undefined,
                  replaces_id: record.id,
                  replaces_updated_at: record.updated_at,
                  document_id: null,
                  issued_on: null,
                  expires_on: null,
                  review_due_on: null,
                  updated_at: undefined,
                  status: "active" as const,
                }
              : {}),
            status:
              ["legacy", "verified", "pending", "incomplete"].includes(record.status) || renew
                ? "active"
                : record.status,
          }
        : {
            user_id: userId,
            request_id: crypto.randomUUID(),
            status: "active",
            accepted_operations: [],
          },
    );
  };
  const save = async () => {
    if (!draft || !user || saving.current || duplicate) return;
    if (draft.status === "active") {
      if (requirements.missingDateOfBirth && !saveIncomplete) {
        toast.error("Add a date of birth to the profile first.");
        return;
      }
      if (!requirements.automaticExpiry && !draft.expires_on && !(saveIncomplete && requirements.missingDateOfBirth)) {
        toast.error("Enter the medical expiry date.");
        return;
      }
      if (documentRequired && missingEvidence) {
        toast.error("Upload or select a supporting medical document.");
        return;
      }
    }
    if (!reviewing) {
      setReviewing(true);
      return;
    }
    saving.current = true;
    setBusy(true);
    try {
      let documentId = draft.document_id;
      if (proof) {
        const validation = studentDocumentValidationError(proof);
        if (validation) throw new Error(validation);
        const path = `${userId}/${crypto.randomUUID()}-${proof.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
        const { error: uploadError } = await supabase.storage
          .from("student-documents")
          .upload(path, proof);
        if (uploadError) throw uploadError;
        const { data: document, error: documentError } = await supabase
          .from("student_documents")
          .insert({
            student_id: userId,
            display_name: `Medical: ${type?.name || draft.medical_type}`,
            original_filename: proof.name,
            storage_path: path,
            mime_type: proof.type || null,
            size_bytes: proof.size,
            uploaded_by: user.id,
          })
          .select("id")
          .single();
        if (documentError) {
          await supabase.storage.from("student-documents").remove([path]);
          throw documentError;
        }
        documentId = document.id;
        setDocuments((previous) => [
          ...previous,
          {
            id: document.id,
            display_name: `Medical: ${type?.name || draft.medical_type}`,
          },
        ]);
        setDraft((previous) =>
          previous ? { ...previous, document_id: documentId } : previous,
        );
        setProof(null);
      }
      const { error: saveError } = await supabase.rpc("save_member_medical", {
        p_record: {
          ...draft,
          ...(saveIncomplete && { save_incomplete: true }),
          expires_on: requirements.automaticExpiry || draft.expires_on || null,
          document_id: documentId || null,
        },
      });
      if (saveError) throw saveError;
      setDraft(null);
      setAudit(null);
      window.dispatchEvent(new Event(MEDICALS_UPDATED));
      toast.success(saveIncomplete ? "Incomplete medical saved" : "Medical record saved");
    } catch (failure) {
      toast.error(
        failure instanceof Error
          ? failure.message
          : (failure as { message?: string })?.message ||
              "Medical could not be saved",
      );
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  const openEvidence = async (id: string) => {
    const { data, error: failure } = await supabase
      .from("student_documents")
      .select("storage_path")
      .eq("id", id)
      .single();
    if (failure) {
      toast.error("Evidence could not be opened");
      return;
    }
    const { data: link, error: linkError } = await supabase.storage
      .from("student-documents")
      .createSignedUrl(data.storage_path, 60);
    if (linkError) {
      toast.error("Evidence could not be opened");
      return;
    }
    window.open(link.signedUrl, "_blank", "noopener,noreferrer");
  };
  return (
    <section className="space-y-2 text-slate-900 dark:text-slate-100">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Medicals &amp; declarations</h3>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => start()}
            disabled={
              loading ||
              settingsLoading ||
              Boolean(error || settingsError) ||
              busy
            }
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-50 dark:text-blue-300 dark:hover:bg-blue-950/40"
          >
            <Plus size={13} />
            {current.length ? "Add another medical type" : "Add medical"}
          </button>
        )}
      </div>
      {loading || settingsLoading ? (
        <p className="flex items-center gap-2">
          <Loader2 className="animate-spin" size={16} />
          Loading medicals…
        </p>
      ) : error || settingsError ? (
        <p role="alert" className="text-red-600">
          Medicals could not be loaded. Refresh before checking eligibility.
        </p>
      ) : (
        <>
          {shown.length === 0 && (
            <p className="py-2 text-xs text-slate-500 dark:text-slate-400">
              {history ? "No previous medicals." : "No medicals recorded."}
            </p>
          )}
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {shown.map((record) => {
              const currency = medicalRecordCurrency(record, dateOfBirth);
              const reminderHidden = user?.id === userId && reminders.isHidden(medicalReminderKey(record.medical_type));
              return (
                <details key={record.id} open={!history && !reminderHidden} className="group">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-md py-2.5 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500 [&::-webkit-details-marker]:hidden">
                    <span className="min-w-0 font-medium">
                      {record.medical_type}
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span
                        className={`text-xs ${(!reminderHidden && currency.state === "expired") || record.status === "suspended" || record.status === "incomplete" ? "text-amber-700 dark:text-amber-300" : "text-slate-500 dark:text-slate-400"}`}
                      >
                        {record.status === "incomplete"
                          ? "Incomplete · "
                          : record.status === "suspended"
                          ? "Suspended · "
                          : currency.state === "expired"
                            ? "Expired · "
                            : ""}
                        {currency.effectiveExpiry
                          ? currency.effectiveExpiry.toLocaleDateString(
                              "en-AU",
                              {
                                day: "numeric",
                                month: "short",
                                year: "numeric",
                              },
                            )
                          : "Expiry not recorded"}
                      </span>
                      <ChevronDown
                        size={13}
                        className="text-slate-400 transition-transform group-open:rotate-180"
                        aria-hidden="true"
                      />
                    </span>
                  </summary>
                  <div className="pb-3">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {["active", "verified", "legacy", "pending"].includes(
                        record.status,
                      )
                        ? record.review_state === "approved"
                          ? "Staff verified"
                          : record.review_state === "pending"
                            ? "Awaiting staff review"
                            : record.review_state === "changes_requested"
                              ? "Correction requested"
                              : record.admin_confirmed_without_document
                                ? "Entered by an administrator"
                                : "Self-declared - not staff verified"
                        : record.status}{" "}
                      · {record.status === "incomplete" ? "Complete the record before using it for bookings" : currency.label}
                    </p>
                    {record.review_note && (
                      <p className="mt-2 text-sm text-amber-700">
                        Staff review: {record.review_note}
                      </p>
                    )}
                    {record.restrictions && (
                      <p className="mt-2 text-sm">
                        Conditions / review note: {record.restrictions}
                      </p>
                    )}
                    <div className="mt-3 flex flex-wrap gap-4 text-sm font-semibold text-blue-700 dark:text-blue-300">
                      {record.document_id && canOpenEvidence(record.document_id) && (
                        <button
                          type="button"
                          onClick={() => void openEvidence(record.document_id!)}
                          className="inline-flex items-center gap-1"
                        >
                          <FileText size={14} />
                          View evidence
                        </button>
                      )}
                      {canEdit && !history && !["suspended", "incomplete"].includes(record.status) && (
                        <button
                          type="button"
                          onClick={() => start(record, true)}
                        >
                          Renew medical
                        </button>
                      )}
                      {canEdit &&
                        (staff ||
                          [
                            "active",
                            "verified",
                            "legacy",
                            "pending",
                            "incomplete",
                            "withdrawn",
                          ].includes(record.status)) && (
                          <button type="button" onClick={() => start(record)}>
                            Correct details
                          </button>
                        )}
                    </div>
                  </div>
                </details>
              );
            })}
          </div>
          <details className="text-xs text-slate-500 dark:text-slate-400">
            <summary className="w-fit cursor-pointer py-1">
              Previous medicals and change history
            </summary>
            <div className="flex flex-wrap gap-4 py-2 text-xs">
              <button
                type="button"
                onClick={() => setHistory(!history)}
                className="text-blue-700 dark:text-blue-300"
              >
                {history
                  ? "Back to current medicals"
                  : `Previous medicals (${previous.length})`}
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (audit) {
                    setAudit(null);
                    return;
                  }
                  const { data, error: auditError } = await supabase
                    .from("member_medical_audit")
                    .select(
                      "id,action,created_at,before_record,after_record,actor_id",
                    )
                    .eq("user_id", userId)
                    .order("created_at", { ascending: false });
                  if (auditError) toast.error("Audit could not be loaded");
                  else {
                    const actorIds = [
                      ...new Set(
                        (data || []).map((row) => row.actor_id).filter(Boolean),
                      ),
                    ];
                    const actors = actorIds.length
                      ? await loadBatchedQuery(actorIds, (batchIds, from, to) => supabase
                          .from("users")
                          .select("id,name")
                          .in("id", batchIds).order('id').range(from, to))
                      : { data: [] };
                    setAudit(
                      (data || []).map((row) => ({
                        ...row,
                        actor_name:
                          actors.data?.find(
                            (actor) => actor.id === row.actor_id,
                          )?.name ||
                          (row.actor_id ? "Recorded user" : "System"),
                      })),
                    );
                  }
                }}
                className="text-blue-700 dark:text-blue-300"
              >
                {audit ? "Hide audit history" : "View audit history"}
              </button>
            </div>
            {audit && (
              <ul className="space-y-1 text-xs">
                {audit.map((item) => (
                  <li key={item.id}>
                    {new Date(item.created_at).toLocaleString()} ·{" "}
                    {item.action.replaceAll("_", " ")} · {item.actor_name}
                    {(
                      [
                        "expires_on",
                        "status",
                        "restrictions",
                        "review_state",
                        "review_note",
                      ] as const
                    )
                      .filter(
                        (key) =>
                          item.before_record?.[key] !==
                          item.after_record?.[key],
                      )
                      .map((key) => (
                        <div key={key}>
                          {key.replaceAll("_", " ")}:{" "}
                          {String(item.before_record?.[key] || "Not recorded")}{" "}
                          → {String(item.after_record?.[key] || "Not recorded")}
                        </div>
                      ))}
                    {item.before_record?.document_id &&
                      canOpenEvidence(item.before_record.document_id) &&
                      item.before_record.document_id !==
                        item.after_record.document_id && (
                        <button
                          type="button"
                          className="text-blue-700"
                          onClick={() =>
                            void openEvidence(item.before_record!.document_id!)
                          }
                        >
                          View previous document
                        </button>
                      )}
                    {item.after_record?.document_id && canOpenEvidence(item.after_record.document_id) && (
                      <button
                        type="button"
                        className="ml-2 text-blue-700"
                        onClick={() =>
                          void openEvidence(item.after_record.document_id!)
                        }
                      >
                        View saved document
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </details>
        </>
      )}
      {draft && (
        <div className="space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-4 dark:border-blue-800 dark:bg-blue-950/30">
          <div className="flex justify-between">
            <h4 className="font-semibold">
              {reviewing
                ? "Check your changes"
                : draft.id
                  ? "Correct details"
                  : draft.replaces_id
                    ? "Renew medical"
                    : "Add medical / declaration"}
            </h4>
            <button
              type="button"
              disabled={busy}
              onClick={() => setDraft(null)}
              aria-label="Close medical editor"
            >
              <X size={18} />
            </button>
          </div>
          <p className="text-xs">
            {draft.replaces_id
              ? "Your previous medical and documents will be kept in history."
              : "Correct dates or documents here. Every change is kept in history."}
          </p>
          <fieldset disabled={busy || reviewing} className="space-y-3">
            <label className="block text-sm">
              Medical type
              <select
                className={inputClass}
                value={draft.type_id || ""}
                disabled={Boolean(draft.id || draft.replaces_id)}
                onChange={(event) => {
                  const selected = settings.medicalTypes.find(
                    (item) => item.id === event.target.value,
                  );
                  setDraft((previous) => ({
                    ...previous!,
                    type_id: event.target.value,
                    medical_type: selected?.name,
                    accepted_operations:
                      selected?.acceptedOperations ||
                      defaultMedicalOperations(selected?.name || ""),
                  }));
                }}
              >
                <option value="">Choose medical type</option>
                {settings.medicalTypes
                  .filter((item) => item.isActive || item.id === draft.type_id)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
              </select>
            </label>
            {duplicate && (
              <div
                role="alert"
                className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900"
              >
                A current {duplicate.medical_type} already exists.{" "}
                <button
                  type="button"
                  className="underline"
                  onClick={() => start(duplicate)}
                >
                  Update existing medical
                </button>
                {duplicate.status !== "incomplete" && (
                  <>
                    {" or "}
                    <button type="button" className="underline" onClick={() => start(duplicate, true)}>
                      Renew medical
                    </button>
                  </>
                )}
                .
              </div>
            )}
            {requirements.missingDateOfBirth && !saveIncomplete && (
              <p
                role="alert"
                className="text-sm text-amber-700 dark:text-amber-300"
              >
                Add a date of birth to the profile to calculate this medical's
                expiry.
              </p>
            )}
            <label className="block text-sm">
              Expiry date
              <input
                type="date"
                className={inputClass}
                value={requirements.automaticExpiry || draft.expires_on || ""}
                readOnly={Boolean(requirements.automaticExpiry)}
                required={!requirements.automaticExpiry && !(saveIncomplete && requirements.missingDateOfBirth)}
                onChange={(event) =>
                  set("expires_on", event.target.value || null)
                }
              />
            </label>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {requirements.automaticExpiry
                ? `Valid until age ${type?.validUntilAge || draft.valid_until_age}. This date is calculated from your date of birth. Correct your profile date of birth if it is wrong. No supporting document is required before that birthday.`
                : requirements.missingDateOfBirth
                  ? "Add the member’s date of birth to determine which expiry and evidence rules apply."
                  : isAdmin
                    ? "Enter the expiry date shown on the medical. You can attach a document for the member’s file."
                    : type?.validityMode === "until_age" || draft.validity_mode === "until_age"
                      ? `From age ${type?.validUntilAge || draft.valid_until_age}, add a supporting document and its expiry date to keep using this medical type.`
                      : "Enter the expiry date shown on the medical and attach a supporting document."}
            </p>
            <label className="block text-sm">
              Existing evidence
              <select
                className={inputClass}
                value={draft.document_id || ""}
                onChange={(e) => set("document_id", e.target.value || null)}
              >
                <option value="">No existing document selected</option>
                {documents.map((document) => (
                  <option key={document.id} value={document.id}>
                    {document.display_name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              Supporting document{" "}
              {documentRequired ? "(required for a complete record)" : "(optional)"}
              <input
                type="file"
                className={inputClass}
                onChange={(e) => setProof(e.target.files?.[0] || null)}
              />
            </label>
            <label className="block text-sm">
              Operating restrictions / notes
              <textarea
                className={inputClass}
                rows={2}
                value={draft.restrictions || ""}
                onChange={(e) => set("restrictions", e.target.value)}
              />
            </label>
            {staff && (
              <label className="block text-sm">
                Record status
                <select
                  className={inputClass}
                  value={draft.status}
                  onChange={(e) => set("status", e.target.value)}
                >
                  <option value="active">Active</option>
                  {staff && (
                    <>
                      <option value="superseded">Superseded</option>
                      <option value="suspended">
                        Suspended — requires medical review
                      </option>
                    </>
                  )}
                  <option value="withdrawn">Withdrawn</option>
                </select>
              </label>
            )}
          </fieldset>
          {saveIncomplete && (
            <div role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <p className="font-semibold">Save as incomplete</p>
              <p>
                The member’s date of birth is missing. Add it to the profile and complete this medical before it can satisfy booking requirements.
              </p>
            </div>
          )}
          {isAdmin && draft.status === "active" && missingEvidence && !saveIncomplete && (
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              Confirm the medical type and expiry before saving without a supporting document.
            </p>
          )}
          <p className="text-xs">
            Currency and staff verification are shown separately. Evidence goes
            to staff for review; existing expiry and eligibility rules still
            apply.
          </p>
          {reviewing && (
            <div className="rounded-lg bg-white p-3 text-sm dark:bg-slate-900">
              <p>{draft.medical_type}</p>
              <p>
                Expiry: {original?.expires_on || "Not recorded"} →{" "}
                {requirements.automaticExpiry ||
                  draft.expires_on ||
                  "Not recorded"}
              </p>
              <p>Status: {saveIncomplete ? "Incomplete" : draft.status}</p>
              <p>Notes: {draft.restrictions || "None"}</p>
              <p>
                Document:{" "}
                {proof?.name ||
                  documents.find((d) => d.id === draft.document_id)
                    ?.display_name ||
                  "None"}
              </p>
              <p>
                {draft.replaces_id
                  ? "The previous medical will move to history."
                  : draft.id
                    ? "This updates the existing record and retains its history."
                    : "A new medical record will be created."}
              </p>
              <button
                type="button"
                disabled={busy}
                className="mt-2 text-blue-700"
                onClick={() => {
                  setReviewing(false);
                  set("request_id", crypto.randomUUID());
                }}
              >
                Back to edit
              </button>
            </div>
          )}
          <button
            type="button"
            disabled={
              busy || Boolean(duplicate) || (!draft.type_id && !draft.id)
            }
            onClick={() => void save()}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {busy
              ? "Saving…"
              : reviewing
                ? saveIncomplete ? "Save incomplete medical" : "Confirm and save"
                : "Review changes"}
          </button>
        </div>
      )}
    </section>
  );
}
