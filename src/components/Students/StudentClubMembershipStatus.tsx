import React, { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { memberCardMembershipPresentation, type MemberDirectoryMembershipSummary } from '../../utils/memberCardSummary';

interface MembershipRow {
  user_id: string;
  legal_status: string | null;
  membership_class_name: string | null;
  membership_class_code: string | null;
  application_status: string | null;
  application_class_name: string | null;
}

export function StudentClubMembershipStatus({ studentId }: { studentId: string }) {
  const [summary, setSummary] = useState<MemberDirectoryMembershipSummary>();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setFailed(false);
    setSummary(undefined);
    void (async () => {
      try {
        const { data, error } = await supabase.rpc('get_member_directory_membership_summaries').eq('user_id', studentId).maybeSingle<MembershipRow>();
        if (error) throw error;
        if (!data) throw new Error('Membership summary unavailable');
        if (active) setSummary({ userId: data.user_id, legalStatus: data.legal_status, membershipClassName: data.membership_class_name, membershipClassCode: data.membership_class_code, applicationStatus: data.application_status, applicationClassName: data.application_class_name });
      } catch { if (active) setFailed(true); }
      finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, [studentId, attempt]);
  const status = memberCardMembershipPresentation(summary, loading, failed);
  const colour = status.tone === 'current'
    ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'
    : status.tone === 'pending' ? 'bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-200'
    : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200';
  return <div aria-live="polite">
    <p className="block text-xs font-medium uppercase tracking-wide text-gray-500">BFC membership</p>
    <div className="mt-1 flex flex-wrap items-center gap-2">
      <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${colour}`}>{status.label}</span>
      <span className="text-sm text-gray-700 dark:text-slate-300">{status.detail}</span>
      {failed && <button type="button" onClick={() => setAttempt(value => value + 1)} className="text-sm font-medium text-blue-700 underline">Retry</button>}
    </div>
  </div>;
}
