import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface SupervisionDutyOverrideRequest {
  reasons: string[];
  supervisorName: string;
  bookingLabel: string;
  resolve: (reason: string | null) => void;
}

export const SupervisionDutyOverrideModal: React.FC<{ request: SupervisionDutyOverrideRequest }> = ({ request }) => {
  const [reason, setReason] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return createPortal(
    <dialog ref={dialog} aria-labelledby="supervision-duty-title"
      onCancel={event => { event.preventDefault(); request.resolve(null); }}
      className="m-auto w-[calc(100%-2rem)] max-h-[calc(var(--portal-viewport-height)*0.9)] max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 text-slate-900 shadow-2xl backdrop:bg-slate-950/60 dark:bg-slate-900 dark:text-white">
      <h2 id="supervision-duty-title" className="text-lg font-bold">Supervision blocked by duty limits</h2>
      <p className="mt-2 text-sm">{request.supervisorName} · {request.bookingLabel}</p>
      <ul className="mt-4 list-disc space-y-2 rounded-xl bg-amber-50 p-4 pl-8 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">
        {request.reasons.map(reason => <li key={reason}>{reason}</li>)}
      </ul>
      <p className="mt-4 text-sm">As CFI / DCFI, you can ignore these duty limits for this supervision assignment. Your name and reason will be recorded.</p>
      <label htmlFor="supervision-duty-reason" className="mt-4 block text-sm font-semibold">Reason for overriding the limit</label>
      <textarea id="supervision-duty-reason" value={reason} onChange={event => setReason(event.target.value)} rows={3}
        className="mt-2 w-full rounded-lg border border-slate-300 bg-white p-3 text-slate-900 dark:border-slate-600 dark:bg-slate-950 dark:text-white" />
      <div className="mt-5 flex justify-end gap-3">
        <button type="button" onClick={() => request.resolve(null)} className="rounded-lg border px-4 py-2">Cancel</button>
        <button type="button" disabled={!reason.trim()} onClick={() => request.resolve(reason.trim())}
          className="rounded-lg bg-amber-700 px-4 py-2 font-semibold text-white disabled:opacity-50">Ignore limit and assign</button>
      </div>
    </dialog>, document.body,
  );
};
