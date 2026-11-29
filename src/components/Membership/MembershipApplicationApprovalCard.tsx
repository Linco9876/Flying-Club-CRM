import React from 'react';
import {Check, X} from 'lucide-react';
import type {MembershipApplication} from '../../types';

export function MembershipApplicationApprovalCard({application, applicantName, payment, busy, onApprove, onReject}: {
 application: MembershipApplication; applicantName?: React.ReactNode; payment: React.ReactNode;
 busy: boolean; onApprove: () => void; onReject: () => void;
}) {
 return <article className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
  <div className="grid gap-4 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-6 sm:p-5">
   <div className="min-w-0">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
     <h3 className="text-base font-semibold text-slate-950">{applicantName || application.userName || 'Applicant'}</h3>
     <span className="rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-600">{application.membershipClassName}</span>
    </div>
    <p className="mt-2 break-all text-sm text-slate-700">{application.userEmail}</p>
    {application.residentialAddress&&<p className="mt-1 break-words text-sm text-slate-500">{application.residentialAddress}</p>}
    {application.guardianName&&<p className="mt-1 text-sm text-slate-500">Guardian: {application.guardianName}</p>}
   </div>
   <div className="border-t border-slate-100 pt-3 sm:min-w-48 sm:border-0 sm:pt-0">{payment}</div>
  </div>
  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 sm:px-5">
   <p className="text-xs text-slate-500">Applied {new Date(application.submittedAt).toLocaleDateString('en-AU',{day:'numeric',month:'short',year:'numeric'})}</p>
   <div className="flex items-center gap-2">
    <button type="button" disabled={busy} onClick={onReject} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-600 hover:border-red-200 hover:bg-red-50 hover:text-red-700 disabled:opacity-50"><X className="h-4 w-4" />Reject</button>
    <button type="button" disabled={busy} onClick={onApprove} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-emerald-700 px-4 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"><Check className="h-4 w-4" />Approve</button>
   </div>
  </div>
 </article>;
}
