import { useCallback, useEffect, useState } from 'react';
import { ArrowUpRight, ClipboardList, RotateCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { format } from 'date-fns';
import { supabase } from '../../lib/supabase';
import { getBookingCalendarRoute } from '../../utils/notificationDestination';
import { openOutstandingRecordPopup } from '../../utils/outstandingRecordPopup';
import { recentRpcRetest, rpcRetestDeadline } from '../../utils/rpcReviewWorkflow';

interface QueueItem {
  id: string;
  title: string;
  detail: string;
  due: string;
  to?: string;
  open?: () => void;
}

interface QueueGroup {
  label: string;
  rows: QueueItem[];
  to?: string;
}

interface QueueScope {
  userId: string;
  admin: boolean;
  cfi: boolean;
}

const take = 5;
const person = (relation: unknown) => (relation as { name?: string } | null)?.name;
const dueLabel = (date: string) => format(new Date(date.length === 10 ? `${date}T12:00:00` : date), 'EEE d MMM');

async function getBookingTasks({ userId, admin, cfi }: QueueScope, kind: 'approval' | 'supervision'): Promise<QueueGroup> {
  let request = supabase.from('bookings')
    .select('id,start_time,guest_name,student:student_id(name),instructor:instructor_id(name),aircraft:aircraft_id(registration)')
    .is('deleted_at', null).gt('end_time', new Date().toISOString())
    .order('start_time').limit(take);
  if (kind === 'approval') {
    request = request.eq('status', 'pending_approval');
    if (!admin) request = request.eq('instructor_id', userId);
  } else {
    request = request.eq('supervision_required', true).eq('supervision_status', 'pending')
      .in('status', ['pending_approval', 'pending_supervision', 'confirmed']);
    if (!cfi) request = request.eq('instructor_id', userId);
  }
  const { data, error } = await request;
  if (error) throw error;
  return {
    label: kind === 'approval' ? 'Booking approvals' : 'Uncovered supervision',
    to: '/calendar',
    rows: (data ?? []).map(row => ({
      id: row.id,
      title: row.guest_name || person(row.student) || 'Booking',
      detail: kind === 'approval'
        ? [person(row.instructor) || 'Instructor to assign', (row.aircraft as unknown as { registration?: string })?.registration].filter(Boolean).join(' · ')
        : cfi ? 'CFI to allocate supervisor' : 'Your booking needs a supervisor',
      due: `${dueLabel(row.start_time)} · ${format(new Date(row.start_time), 'h:mm a')}`,
      to: `${getBookingCalendarRoute(row.id)}&actions=1`,
    })),
  };
}

async function getOverdueTasks({ userId, admin, cfi }: QueueScope): Promise<QueueGroup> {
  const before = new Date(Date.now() - 7 * 86400000).toISOString();
  const getLogs = (table: 'flight_logs' | 'ground_session_logs') => {
    let query = supabase.from(table)
      .select('id,booking_id,start_time,student_id,instructor_id')
      .not('instructor_id', 'is', null).not('student_id', 'is', null)
      .eq('training_record_status', 'pending').lt('start_time', before).order('start_time').limit(15);
    if (!admin && !cfi) query = query.eq('instructor_id', userId);
    return query;
  };
  const [flight, ground] = await Promise.all([getLogs('flight_logs'), getLogs('ground_session_logs')]);
  if (flight.error || ground.error) throw flight.error || ground.error;
  const logs = [
    ...(flight.data ?? []).map(row => ({ ...row, ground: false })),
    ...(ground.data ?? []).map(row => ({ ...row, ground: true })),
  ].sort((a, b) => a.start_time.localeCompare(b.start_time));
  if (logs.length === 0) return { label: 'Overdue training records', rows: [] };
  const bookingIds = [...new Set(logs.map(row => row.booking_id).filter(Boolean))];
  const peopleIds = [...new Set(logs.flatMap(row => [row.student_id, row.instructor_id]).filter(Boolean))];
  const [people, existing] = await Promise.all([
    supabase.from('users').select('id,name').in('id', peopleIds),
    supabase.from('training_records').select('flight_log_id,ground_session_log_id,booking_id')
      .in('status', ['submitted', 'locked'])
      .or([
        flight.data?.length ? `flight_log_id.in.(${flight.data.map(log => log.id).join(',')})` : '',
        ground.data?.length ? `ground_session_log_id.in.(${ground.data.map(log => log.id).join(',')})` : '',
        bookingIds.length ? `booking_id.in.(${bookingIds.join(',')})` : '',
      ].filter(Boolean).join(',')),
  ]);
  if (people.error || existing.error) throw people.error || existing.error;
  const names = new Map((people.data ?? []).map(row => [row.id, row.name]));
  return {
    label: 'Overdue training records',
    to: '/training/outstanding-records',
    rows: logs.filter(log => !(existing.data ?? []).some(record =>
      log.ground ? record.ground_session_log_id === log.id
        : record.flight_log_id === log.id || (!record.ground_session_log_id && log.booking_id && record.booking_id === log.booking_id)
    )).slice(0, take).map(log => ({
      id: log.id,
      title: names.get(log.student_id) || 'Training record',
      detail: `${names.get(log.instructor_id) || 'Assigned instructor'} · ${log.ground ? 'Ground session' : 'Flight'}`,
      due: `Logged ${dueLabel(log.start_time)}`,
      open: () => openOutstandingRecordPopup(log.ground ? { groundSessionLogId: log.id } : { flightLogId: log.id }),
    })),
  };
}

async function getReviewTasks({ userId, admin, cfi }: QueueScope): Promise<QueueGroup> {
  const today = format(new Date(), 'yyyy-MM-dd');
  let query = supabase.from('flight_review_records')
    .select('id,candidate_id,reviewer_user_id,review_type,status,review_date,created_at,flight_log_id,retest_of_id,retest_root_id')
    .gte('review_date', format(new Date(Date.now() - 31 * 86400000), 'yyyy-MM-dd'))
    .in('review_type', ['raaus_rpc_flight_test', 'raaus_cross_country_flight_test'])
    .order('review_date', { ascending: false }).limit(100);
  if (!admin && !cfi) query = query.eq('reviewer_user_id', userId);
  const { data, error } = await query;
  if (error) throw error;
  const reviews = (data ?? []).map(row => ({
    id: row.id, candidateId: row.candidate_id, reviewerId: row.reviewer_user_id,
    reviewType: row.review_type, status: row.status, reviewDate: row.review_date,
    createdAt: row.created_at, flightLogId: row.flight_log_id || undefined,
    retestOfId: row.retest_of_id || undefined, retestRootId: row.retest_root_id || undefined,
  }));
  const pending = reviews.filter(review =>
    recentRpcRetest(reviews, review.candidateId, today, undefined, review.reviewType)?.id === review.id
  ).slice(0, take);
  if (!pending.length) return { label: 'Flight test continuations', rows: [] };
  const { data: people, error: peopleError } = await supabase.from('users').select('id,name')
    .in('id', [...new Set(pending.flatMap(review => [review.candidateId, review.reviewerId]).filter(Boolean))]);
  if (peopleError) throw peopleError;
  const names = new Map((people ?? []).map(row => [row.id, row.name]));
  return {
    label: 'Flight test continuations',
    to: '/training?workspace=reviews',
    rows: pending.map(review => ({
      id: review.id,
      title: names.get(review.candidateId) || 'Flight test',
      detail: names.get(review.reviewerId) || 'Assigned examiner',
      due: `By ${dueLabel(rpcRetestDeadline(reviews.find(root => root.id === review.retestRootId)?.reviewDate ?? review.reviewDate))}`,
      to: `/students/${review.candidateId}?subtab=reviews&reviewId=${review.id}`,
    })),
  };
}

async function getMembershipTasks(): Promise<QueueGroup> {
  const [applications, changes] = await Promise.all([
    supabase.from('membership_applications').select('id,automatic_commencement_at,applicant:user_id(name)')
      .eq('status', 'pending').order('automatic_commencement_at').limit(take),
    supabase.from('membership_change_requests').select('id,status,submitted_at,member:membership_change_requests_user_id_fkey(name)')
      .in('status', ['needs_review', 'pending']).order('submitted_at').limit(take),
  ]);
  if (applications.error || changes.error) throw applications.error || changes.error;
  return {
    label: 'Membership decisions',
    to: '/membership?tab=applications',
    rows: [
      ...(applications.data ?? []).map(row => ({
        id: row.id, title: person(row.applicant) || 'Membership applicant', detail: 'Application · Membership admin',
        due: `Auto-commences ${dueLabel(row.automatic_commencement_at)}`,
        to: `/membership?tab=applications&applicationId=${row.id}`,
      })),
      ...(changes.data ?? []).map(row => ({
        id: row.id, title: person(row.member) || 'Member', detail: row.status === 'needs_review' ? 'Membership change needs review' : 'Membership change request',
        due: `Submitted ${dueLabel(row.submitted_at)}`,
        to: `/membership?tab=applications&changeId=${row.id}`,
      })),
    ].slice(0, take),
  };
}

export function HomeWorkQueue({ userId, admin, cfi }: QueueScope) {
  const [groups, setGroups] = useState<Array<QueueGroup | undefined>>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload(value => value + 1), []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    const scope = { userId, admin, cfi };
    const started = performance.now();
    void Promise.allSettled([
      getBookingTasks(scope, 'approval'),
      getBookingTasks(scope, 'supervision'),
      getOverdueTasks(scope),
      getReviewTasks(scope),
      ...(admin ? [getMembershipTasks()] : []),
    ]).then(results => {
      if (!active) return;
      setGroups(previous => results.map((result, index) => result.status === 'fulfilled' ? result.value : previous[index]));
      setFailed(results.some(result => result.status === 'rejected'));
      setLoading(false);
      performance.measure('bfc.home.work-queue', { start: started, end: performance.now() });
    });
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [userId, admin, cfi, reload, refresh]);

  const shown = groups.filter((group): group is QueueGroup => Boolean(group?.rows.length));
  return (
    <section aria-labelledby="work-queue-title" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900">
      <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3 sm:px-5 dark:border-slate-700">
        <span className="rounded-xl bg-blue-100 p-2 text-blue-700 dark:bg-blue-950 dark:text-blue-300"><ClipboardList className="h-5 w-5" aria-hidden="true" /></span>
        <h2 id="work-queue-title" className="flex-1 font-bold text-slate-950 dark:text-white">Staff work queue</h2>
        <button type="button" onClick={refresh} disabled={loading} aria-label="Refresh staff work queue" title="Refresh" className="grid size-11 place-items-center rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-800">
          <RotateCw className={`size-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
        </button>
      </div>
      {failed && <p role="status" className="px-5 py-3 text-sm text-amber-800 dark:text-amber-300">Some tasks couldn’t load. Use Refresh to try again.</p>}
      {!shown.length && !failed && <p role="status" className="px-5 py-4 text-sm text-slate-600 dark:text-slate-300">{loading ? 'Checking for tasks…' : 'You’re up to date.'}</p>}
      {shown.length > 0 && (
        <div className={`grid gap-3 p-3 sm:p-4 ${shown.length > 1 ? 'sm:grid-cols-2' : ''} ${shown.length > 2 ? 'xl:grid-cols-3' : ''}`}>
          {shown.map(group => (
            <div key={group.label} className="min-w-0 rounded-xl border border-slate-200 dark:border-slate-700">
              <div className="flex items-center justify-between gap-2 px-3 py-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{group.label}</h3>
                {group.to && <Link to={group.to} className="grid min-h-10 min-w-10 place-items-center rounded-lg text-blue-700 hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-slate-800" aria-label={`Open ${group.label.toLowerCase()}`}><ArrowUpRight className="size-4" /></Link>}
              </div>
              <ul className="divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
                {group.rows.map(row => {
                  const content = <><span className="min-w-0"><span className="block truncate text-sm font-semibold text-slate-900 dark:text-white">{row.title}</span><span className="block text-xs text-slate-600 dark:text-slate-300">{row.detail}</span></span><span className="text-right text-xs font-medium text-slate-600 dark:text-slate-300">{row.due}</span></>;
                  const classes = 'grid min-h-12 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-3 py-2 text-left hover:bg-blue-50 focus-visible:outline focus-visible:outline-blue-500 dark:hover:bg-slate-800';
                  return <li key={row.id}>{row.to ? <Link to={row.to} className={classes}>{content}</Link> : <button type="button" onClick={row.open} className={classes}>{content}</button>}</li>;
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
