import { loadBatchedQuery } from '../../utils/trainingRecordQueries';
import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../context/AuthContext";
import { MEDICALS_UPDATED } from "../../hooks/useMedicalRecords";
import type { MedicalRecord } from "../../utils/medicalRecords";
import { ChevronDown, ShieldCheck } from "lucide-react";

export function MedicalReviewQueue() {
  const { user } = useAuth();
  const staff = (user?.roles || [user?.role]).some((role) =>
    ["admin", "cfi", "senior_instructor", "instructor"].includes(role || ""),
  );
  const [open, setOpen] = useState(false);
  const [records, setRecords] = useState<MedicalRecord[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<MedicalRecord | null>(null);
  const [note, setNote] = useState("");
  const [evidence, setEvidence] = useState<{
    url: string;
    name: string;
    mime: string;
  } | null>(null);
  const [previous, setPrevious] = useState<Partial<MedicalRecord> | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [version, setVersion] = useState(0);
  const request = useRef(0);
  useEffect(() => {
    const refresh = () => setVersion((v) => v + 1);
    window.addEventListener(MEDICALS_UPDATED, refresh);
    return () => window.removeEventListener(MEDICALS_UPDATED, refresh);
  }, []);
  useEffect(() => {
    if (!open || !staff) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    void (async () => {
      const { data, error: failure } = await supabase
        .from("member_medicals")
        .select("*")
        .in("status", ["active", "verified", "legacy", "pending"])
        .in("review_state", ["pending", "changes_requested"])
        .order("updated_at")
        .limit(200);
      if (cancelled) return;
      if (failure) {
        setError(failure.message);
        setLoading(false);
        return;
      }
      const rows = (data || []) as MedicalRecord[];
      const ids = [...new Set(rows.map((r) => r.user_id))];
      const users = ids.length
        ? await loadBatchedQuery(ids, (batchIds, from, to) => supabase.from("users").select("id,name").in("id", batchIds).order('id').range(from, to))
        : { data: [], error: null };
      if (cancelled) return;
      setNames(
        Object.fromEntries((users.data || []).map((u) => [u.id, u.name])),
      );
      setRecords(rows);
      setLoading(false);
      if (users.error) setError(users.error.message);
    })();
    return () => {
      cancelled = true;
    };
  }, [open, staff, version]);
  const inspect = async (record: MedicalRecord) => {
    const token = ++request.current;
    setSelected(record);
    setNote(record.review_note || "");
    setEvidence(null);
    setPrevious(null);
    const audit = await supabase
      .from("member_medical_audit")
      .select("before_record")
      .eq("medical_id", record.id)
      .in("action", ["updated", "created"])
      .order("created_at", { ascending: false })
      .limit(1);
    if (token !== request.current) return;
    if (audit.error) toast.error("Previous details could not be loaded");
    else setPrevious(audit.data?.[0]?.before_record || null);
    if (!record.document_id) return;
    const doc = await supabase
      .from("student_documents")
      .select("storage_path,original_filename,mime_type")
      .eq("id", record.document_id)
      .single();
    if (token !== request.current) return;
    if (doc.error) {
      toast.error("Evidence could not be loaded");
      return;
    }
    const link = await supabase.storage
      .from("student-documents")
      .createSignedUrl(doc.data.storage_path, 600);
    if (token !== request.current) return;
    if (link.error) toast.error("Evidence could not be opened");
    else
      setEvidence({
        url: link.data.signedUrl,
        name: doc.data.original_filename,
        mime: doc.data.mime_type || "",
      });
  };
  const review = async (action: "approve" | "request_correction") => {
    if (!selected || saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      const { error: failure } = await supabase.rpc("save_member_medical", {
        p_record: {
          ...selected,
          request_id: crypto.randomUUID(),
          review_action: action,
          review_note: note,
        },
      });
      if (failure) throw failure;
      setSelected(null);
      window.dispatchEvent(new Event(MEDICALS_UPDATED));
      toast.success("Review saved");
    } catch (failure) {
      toast.error((failure as Error).message);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  if (!staff) return null;
  return (
    <section className="mb-3 rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-800">
      <button
        type="button"
        className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-left text-sm font-semibold text-blue-700 hover:bg-slate-50 dark:text-blue-300 dark:hover:bg-slate-700 sm:px-4"
        aria-expanded={open}
        aria-controls="medical-review-queue"
        onClick={() => setOpen(!open)}
      >
        <ShieldCheck className="h-4 w-4 shrink-0" />
        Medical review queue
        <ChevronDown className={`ml-auto h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div id="medical-review-queue" className="space-y-3 border-t border-slate-100 p-3 dark:border-slate-700 sm:p-4">
          <p className="text-xs text-slate-500">
            Check evidence and details before approving. Requesting a correction
            does not suspend flying. Manage restrictions or archive duplicate
            records from the member's medical panel.
          </p>
          {loading && <p>Loading medicals…</p>}
          {error && (
            <p role="alert" className="text-red-600">
              {error}
            </p>
          )}
          {!loading && !error && !records.length && (
            <p>No medicals awaiting review.</p>
          )}
          {records.length === 200 && (
            <p>
              Showing the oldest 200 records. More will appear as these are
              reviewed.
            </p>
          )}
          {records.map((r) => (
            <div
              key={r.id}
              className="flex flex-wrap items-center gap-3 border-b py-2 text-sm"
            >
              <span className="font-medium">
                {names[r.user_id] || "Member"}
              </span>
              <span>{r.medical_type}</span>
              <span>Expiry: {r.expires_on || "Not recorded"}</span>
              <span>
                {r.review_state === "changes_requested"
                  ? "Correction requested"
                  : "Awaiting review"}
              </span>
              <button
                type="button"
                className="text-blue-700 dark:text-blue-300"
                onClick={() => void inspect(r)}
              >
                Review
              </button>
              <Link
                className="text-blue-700 dark:text-blue-300"
                to={`/students/${r.user_id}`}
              >
                Member profile / resolve duplicate
              </Link>
            </div>
          ))}
        </div>
      )}
      {selected && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Review medical"
        >
          <div className="max-h-[calc(var(--portal-viewport-height)*0.9)] w-full max-w-5xl overflow-auto rounded-xl bg-white p-6 dark:bg-slate-900">
            <div className="mb-4 flex justify-between">
              <h3 className="font-semibold">
                Review medical — {names[selected.user_id]}
              </h3>
              <button
                autoFocus
                type="button"
                disabled={busy}
                onClick={() => {
                  ++request.current;
                  setSelected(null);
                }}
              >
                Close
              </button>
            </div>
            <div className="grid gap-5 md:grid-cols-2">
              <div>
                {evidence ? (
                  <>
                    <a
                      className="text-blue-700 underline"
                      href={evidence.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open {evidence.name}
                    </a>
                    {evidence.mime === "application/pdf" ? (
                      <iframe
                        title="Medical evidence"
                        src={evidence.url}
                        className="mt-2 h-[calc(var(--portal-viewport-height)*0.55)] w-full"
                      />
                    ) : evidence.mime.startsWith("image/") ? (
                      <img
                        alt="Medical evidence"
                        src={evidence.url}
                        className="mt-2 max-h-[calc(var(--portal-viewport-height)*0.55)]"
                      />
                    ) : (
                      <p className="mt-3 text-sm">
                        Open the document to review it alongside these details.
                      </p>
                    )}
                  </>
                ) : (
                  <p>
                    {selected.document_id
                      ? "Loading evidence…"
                      : "No document attached."}
                  </p>
                )}
              </div>
              <div className="space-y-3 text-sm">
                <h4 className="font-semibold">{selected.medical_type}</h4>
                <p>Expiry: {selected.expires_on || "Not recorded"}</p>
                <p>Conditions: {selected.restrictions || "None recorded"}</p>
                {previous && (
                  <div className="rounded border p-3">
                    <h5 className="font-semibold">Changed details</h5>
                    {(
                      [
                        "expires_on",
                        "document_id",
                        "restrictions",
                        "status",
                      ] as const
                    )
                      .filter((key) => previous[key] !== selected[key])
                      .map((key) => (
                        <p key={key}>
                          {key === "document_id"
                            ? "Supporting document changed"
                            : `${key.replaceAll("_", " ")}: ${previous[key] || "Not recorded"} → ${selected[key] || "Not recorded"}`}
                        </p>
                      ))}
                  </div>
                )}
                <label className="block">
                  Review note
                  <textarea
                    className="mt-1 w-full rounded border p-2 dark:bg-slate-800"
                    value={note}
                    disabled={busy}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Explain any correction needed"
                  />
                </label>
                <div className="flex gap-3">
                  <button
                    className="rounded bg-blue-600 px-3 py-2 text-white disabled:opacity-50"
                    disabled={
                      busy || Boolean(selected.document_id && !evidence)
                    }
                    onClick={() => void review("approve")}
                  >
                    Approve details
                  </button>
                  <button
                    className="rounded border px-3 py-2 disabled:opacity-50"
                    disabled={busy || !note.trim()}
                    onClick={() => void review("request_correction")}
                  >
                    Request correction
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
