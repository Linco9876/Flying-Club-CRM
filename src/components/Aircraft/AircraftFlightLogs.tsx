import { PortalSectionLoader } from '../Layout/PortalSectionLoader';
import { validDateTimeRange } from '../../utils/logDateTime';
import { flightLogPerson } from '../../utils/flightLogPerson';
import { toLogbookDateKey } from '../../utils/logbookEntries';
import { loadPagedQuery } from '../../utils/trainingRecordQueries';
import { loadBatchedQuery } from '../../utils/trainingRecordQueries';
import { SearchableSelect } from '../common/SearchableSelect';
import { BookingHistoryButton } from '../Bookings/BookingHistoryButton';
import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Plane, ArrowLeft, Calendar, ChevronLeft, ChevronRight, Loader2, Pencil, Trash2, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAircraft } from '../../hooks/useAircraft';
import { useFlightLogs } from '../../hooks/useFlightLogs';
import toast from 'react-hot-toast';
import { calculateFlightCost, isPrepaidPaymentMethod, isVoucherPaymentMethod } from '../../utils/billing';
import { fetchUserPrepaidLedgerBalance } from '../../lib/prepaidLedger';
import { StudentFileLink } from '../Students/StudentFileLink';
import { useLatestEffect } from '../../hooks/useLatestEffect';
import { useAuth } from '../../context/AuthContext';
import { can } from '../../utils/rbac';
import { usesManualInvoiceReview } from '../../utils/flightInvoiceReviewDate';
import { FlightLogPaymentDetails } from '../Billing/FlightLogPaymentDetails';
import { AircraftFlightLogPayment, type FlightLogPaymentRecord, type FlightLogReceipt } from './AircraftFlightLogPayment';
import {
  defaultFlightTimeAllocation,
  updateFlightTimeAllocation,
  validateFlightTimeAllocation,
} from '../../utils/flightTimeAllocation';

interface FlightLog {
  aircraft_levy_snapshot: import('../../utils/aircraftLevies').AircraftLevy[];
  id: string;
  booking_id: string | null;
  aircraft_id: string;
  student_id: string;
  instructor_id: string | null;
  external_instructor_name: string | null;
  start_time: string;
  end_time: string;
  start_tach: number;
  end_tach: number;
  flight_duration: number;
  dual_time: number;
  solo_time: number;
  landings: number;
  payment_type: string | null;
  flight_type_id: string | null;
  flight_type_name: string | null;
  observations: string | null;
  hobbs_start: number | null;
  hobbs_end: number | null;
  fuel_start: number | null;
  fuel_end: number | null;
  fuel_added: number | null;
  fuel_type: string | null;
  oil_start: number | null;
  oil_end: number | null;
  oil_added: number | null;
  aircraft_condition: string | null;
  maintenance_notes: string | null;
  created_at: string;
  student_name: string;
  student_profile_id: string | null;
  instructor_name: string | null;
  xero_linked: boolean;
  has_shared_charge: boolean;
  voucher_booking: boolean;
  total_cost: number | null;
  recorded_payment?: FlightLogPaymentRecord;
  recorded_receipts?: FlightLogReceipt[];
}

interface EditLogForm {
  start_time: string;
  end_time: string;
  start_tach: string;
  end_tach: string;
  flight_duration: string;
  dual_time: string;
  solo_time: string;
  landings: string;
  payment_type: string;
  observations: string;
}

interface AircraftFlightLogsProps {
  aircraftIdOverride?: string;
  embedded?: boolean;
  quickView?: { registration: string; onSaved?: () => void };
}

const dateLabel = new Intl.DateTimeFormat('en-AU', { weekday: 'short', day: 'numeric', month: 'short' });
const clockLabel = new Intl.DateTimeFormat('en-AU', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const monthLabel = new Intl.DateTimeFormat('en-AU', { month: 'long', year: 'numeric' });

function shiftMonth(month: string, offset: number) {
  const [year, number] = month.split('-').map(Number);
  const shifted = new Date(year, number - 1 + offset, 1);
  return toLogbookDateKey(shifted.toISOString()).slice(0, 7);
}

function monthStart(month: string) {
  const [year, number] = month.split('-').map(Number);
  return new Date(year, number - 1, 1);
}

export const AircraftFlightLogs: React.FC<AircraftFlightLogsProps> = (props) => {
  const { aircraftId: routeAircraftId } = useParams<{ aircraftId: string }>();
  const aircraftId = props.aircraftIdOverride || routeAircraftId;
  if (props.quickView) {
    return <AircraftFlightLogList key={aircraftId} aircraftId={aircraftId} registration={props.quickView.registration} quickView={props.quickView} embedded />;
  }
  return <AircraftFlightLogsPage key={aircraftId} aircraftId={aircraftId} embedded={props.embedded} />;
};

function AircraftFlightLogsPage({ aircraftId, embedded }: { aircraftId?: string; embedded?: boolean }) {
  const { aircraft } = useAircraft();
  return <AircraftFlightLogList aircraftId={aircraftId} registration={aircraft.find(item => item.id === aircraftId)?.registration} embedded={embedded} />;
}

function AircraftFlightLogList({ aircraftId, registration, embedded, quickView }: {
  aircraftId?: string;
  registration?: string;
  embedded?: boolean;
  quickView?: AircraftFlightLogsProps['quickView'];
}) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { deleteFlightLog, getFlightLogDeleteImpact } = useFlightLogs(undefined, { loadList: false, loadFinancialProviders: false });
  const isQuickView = Boolean(quickView);
  const canViewAllPayments = can(user, 'view-billing');
  const ownBillingId = can(user, 'view-billing', 'own') ? user?.id : undefined;
  const [flightLogs, setFlightLogs] = useState<FlightLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [paymentError, setPaymentError] = useState(false);
  const [selectedMonth, setSelectedMonth] = useState<string>(
    toLogbookDateKey(new Date().toISOString()).slice(0, 7)
  );
  const [actionLog, setActionLog] = useState<FlightLog | null>(null);
  const [editingLog, setEditingLog] = useState<FlightLog | null>(null);
  const [editForm, setEditForm] = useState<EditLogForm | null>(null);
  const [savingLog, setSavingLog] = useState(false);
  const [editError, setEditError] = useState('');
  const [saveFeedback, setSaveFeedback] = useState('');

  const requestId = useRef(0);
  const saving = useRef(false);
  const editTitle = useRef<HTMLHeadingElement>(null);
  const logsHeading = useRef<HTMLHeadingElement>(null);
  const [loadedMonth, setLoadedMonth] = useState<string>();
  const [monthInput, setMonthInput] = useState(selectedMonth);
  const currentMonth = toLogbookDateKey(new Date().toISOString()).slice(0, 7);

  const changeMonth = (month: string) => {
    setMonthInput(month);
    if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month) || month < '1900-01' || month > currentMonth) return;
    if (month !== selectedMonth) setSaveFeedback('');
    setSelectedMonth(month);
  };

  const fetchFlightLogs = async () => {
    if (!aircraftId) return;

    const request = ++requestId.current;
    const current = () => request === requestId.current;
    const monthBounds = isQuickView
      ? [monthStart(selectedMonth).toISOString(), monthStart(shiftMonth(selectedMonth, 1)).toISOString()]
      : undefined;

    try {
      setLoading(true);
      setError(null);
      setPaymentError(false);

      const { data: logsData, error: logsError } = await loadPagedQuery((from, to) => {
        const query = supabase
          .from('flight_logs')
          .select('id,booking_id,aircraft_id,student_id,instructor_id,external_instructor_name,start_time,end_time,start_tach,end_tach,tach_start,tach_end,flight_duration,dual_time,solo_time,has_shared_charge,landings,observations,hobbs_start,hobbs_end,fuel_start,fuel_end,fuel_added,fuel_type,oil_start,oil_end,oil_added,aircraft_condition,maintenance_notes,created_at,passengers,booking:booking_id(instructor_id,is_guest_booking,guest_name,trial_flight_voucher_id,casual_contact:casual_contact_id(name))')
          .eq('aircraft_id', aircraftId);
        if (monthBounds) query.gte('start_time', monthBounds[0]).lt('start_time', monthBounds[1]);
        return query.order('start_time', { ascending: false }).order('id', { ascending: false }).range(from, to);
      });

      if (!current()) return;
      if (logsError) throw logsError;

      const paymentLogIds = isQuickView
        ? (logsData ?? []).filter(log => canViewAllPayments || (ownBillingId && log.student_id === ownBillingId)).map(log => log.id)
        : [];
      const paymentQueries = Promise.all([
        loadBatchedQuery<FlightLogPaymentRecord>(paymentLogIds, (batchIds, from, to) => supabase
          .from('flight_logs')
          .select('id,payment_type,payment_status,total_cost,calculated_cost,xero_invoice_number,xero_invoice_status')
          .eq('aircraft_id', aircraftId).in('id', batchIds).not('is_test_mode', 'is', true)
          .order('id').range(from, to)),
        loadBatchedQuery<FlightLogReceipt>(paymentLogIds, (batchIds, from, to) => {
          const query = supabase.from('account_transactions')
            .select('id,flight_log_id,amount,verified_status,payment_methods(name)')
            .in('flight_log_id', batchIds).eq('type', 'flight_charge')
            .in('verified_status', ['verified', 'pending']).not('is_test_mode', 'is', true);
          if (!canViewAllPayments && ownBillingId) query.eq('user_id', ownBillingId);
          return query.order('created_at').order('id').range(from, to).overrideTypes<FlightLogReceipt[], { merge: false }>();
        }),
      ]);

      const studentIds = [...new Set(logsData?.map((log: any) => log.student_id) || [])];
      const instructorIds = [...new Set(
        logsData
          ?.map((log: any) => log.instructor_id)
          .filter((id): id is string => id !== null) || []
      )];

      const allUserIds = [...new Set([...studentIds, ...instructorIds])];

      const { data: usersData, error: usersError } = allUserIds.length > 0
        ? await loadBatchedQuery(allUserIds, (batchIds, from, to) => supabase
          .from('users')
          .select('id, name, xero_contact_id')
          .in('id', batchIds).order('id').range(from, to))
        : { data: [], error: null };

      if (!current()) return;
      if (usersError) throw usersError;
      const usersMap = new Map(usersData?.map(u => [u.id, u.name]) || []);
      const xeroLinkedStudentIds = new Set(
        (usersData || [])
          .filter(userRow => Boolean(userRow.xero_contact_id))
          .map(userRow => userRow.id)
      );
      const linkedLogIds = (logsData || []).filter(log => xeroLinkedStudentIds.has(log.student_id)).map(log => log.id);
      const { data: financialRows, error: financialRowsError } = linkedLogIds.length > 0
        ? await loadBatchedQuery(linkedLogIds, (batchIds, from, to) => supabase
            .from('flight_logs')
            .select('id,payment_type,flight_type_id,calculated_cost,aircraft_levy_snapshot')
            .in('id', batchIds)
            .eq('aircraft_id', aircraftId).order('id').range(from, to))
        : { data: [], error: null };
      if (!current()) return;
      if (financialRowsError) throw financialRowsError;
      const financialByLog = new Map((financialRows || []).map(row => [row.id, row]));

      const { data: ratesData } = linkedLogIds.length > 0
        ? await supabase.from('aircraft_rates').select('*, flight_types(name)').eq('aircraft_id', aircraftId)
        : { data: null };

      const [payments, receipts] = await paymentQueries;
      if (!current()) return;
      setPaymentError(Boolean(payments.error || receipts.error));
      const paymentsByLog = new Map((payments.data ?? []).map(payment => [payment.id, payment]));
      const receiptsByLog = new Map<string, FlightLogReceipt[]>();
      for (const receipt of receipts.data ?? []) {
        const receiptsForLog = receiptsByLog.get(receipt.flight_log_id) ?? [];
        receiptsForLog.push(receipt);
        receiptsByLog.set(receipt.flight_log_id, receiptsForLog);
      }

      const combinedLogs: FlightLog[] = (logsData || []).map((log: any) => {
        const financial = financialByLog.get(log.id) as any;
        const xeroLinked = xeroLinkedStudentIds.has(log.student_id);
        const rate = financial
          ? ratesData?.find((item: any) => item.flight_type_id === financial.flight_type_id)
          : null;
        const usesInvoiceReview = usesManualInvoiceReview(log.start_time);
        const calculatedCost = !xeroLinked
          ? null
          : financial?.calculated_cost != null
          ? parseFloat(financial.calculated_cost)
          : calculateFlightCost({
            rate: rate ? {
              chargeType: rate.charge_type,
              soloRate: parseFloat(rate.solo_rate || 0),
              dualRate: parseFloat(rate.dual_rate || 0),
              flatSurcharge: parseFloat(rate.flat_surcharge || 0),
              weekendSurcharge: parseFloat(rate.weekend_surcharge || 0),
            } : null,
            durationHours: parseFloat(log.flight_duration || 0),
            isDual: Boolean(log.instructor_id || (usesInvoiceReview && log.booking?.instructor_id)),
            externalInstructorName: log.external_instructor_name,
            legacyLoggedHours: usesInvoiceReview ? undefined : { solo: log.solo_time, dual: log.dual_time },
            passengerCount: log.passengers,
            startTime: log.start_time,
            timeZone: log.external_instructor_name ? 'Australia/Sydney' : undefined,
          });

        return {
          id: log.id,
          aircraft_levy_snapshot: financial?.aircraft_levy_snapshot || [],
          booking_id: log.booking_id,
          aircraft_id: log.aircraft_id,
          student_id: log.student_id,
          instructor_id: log.instructor_id,
          external_instructor_name: log.external_instructor_name,
          start_time: log.start_time,
          end_time: log.end_time,
          start_tach: parseFloat(log.start_tach ?? log.tach_start),
          end_tach: parseFloat(log.end_tach ?? log.tach_end),
          flight_duration: parseFloat(log.flight_duration),
          dual_time: parseFloat(log.dual_time || 0),
          solo_time: parseFloat(log.solo_time || 0),
          landings: log.landings || 0,
          payment_type: financial?.payment_type ?? null,
          flight_type_id: financial?.flight_type_id ?? null,
          flight_type_name: rate?.flight_types?.name || null,
          observations: log.observations,
          hobbs_start: log.hobbs_start != null ? parseFloat(log.hobbs_start) : null,
          hobbs_end: log.hobbs_end != null ? parseFloat(log.hobbs_end) : null,
          fuel_start: log.fuel_start != null ? parseFloat(log.fuel_start) : null,
          fuel_end: log.fuel_end != null ? parseFloat(log.fuel_end) : null,
          fuel_added: log.fuel_added != null ? parseFloat(log.fuel_added) : null,
          fuel_type: log.fuel_type,
          oil_start: log.oil_start != null ? parseFloat(log.oil_start) : null,
          oil_end: log.oil_end != null ? parseFloat(log.oil_end) : null,
          oil_added: log.oil_added != null ? parseFloat(log.oil_added) : null,
          aircraft_condition: log.aircraft_condition,
          maintenance_notes: log.maintenance_notes,
          created_at: log.created_at,
          student_name: flightLogPerson(log, {id:log.student_id,name:usersMap.get(log.student_id)}).name,
          student_profile_id: flightLogPerson(log, {id:log.student_id,name:usersMap.get(log.student_id)}).id,
          instructor_name: log.external_instructor_name || (log.instructor_id ? usersMap.get(log.instructor_id) || 'Unknown' : null),
          xero_linked: xeroLinked,
          has_shared_charge: Boolean(log.has_shared_charge),
          voucher_booking: Boolean(log.booking?.trial_flight_voucher_id),
          total_cost: calculatedCost,
          recorded_payment: paymentsByLog.get(log.id),
          recorded_receipts: receiptsByLog.get(log.id),
        };
      });

      if (current()) setFlightLogs(combinedLogs);
    } catch (err) {
      if (!current()) return;
      console.error('Error fetching flight logs:', err);
      setError(err instanceof Error ? err.message : 'Failed to fetch flight logs');
    } finally {
      if (current()) {
        setLoadedMonth(selectedMonth);
        setLoading(false);
      }
    }
  };

  useLatestEffect(() => {
    void fetchFlightLogs();
    return () => { requestId.current += 1; };
  }, [aircraftId, isQuickView ? selectedMonth : null, canViewAllPayments, ownBillingId]);

  useEffect(() => {
    if (isQuickView && editingLog) editTitle.current?.focus();
  }, [isQuickView, editingLog]);

  useEffect(() => {
    if (isQuickView || flightLogs.length === 0) return;

    const months = Array.from(
      new Set(flightLogs.map(log => toLogbookDateKey(log.start_time).slice(0, 7)))
    ).sort().reverse();

    if (!months.includes(selectedMonth)) {
      setSelectedMonth(months[0]);
    }
  }, [flightLogs, selectedMonth, isQuickView]);

  const toDateTimeLocal = (value: string) => {
    const date = new Date(value);
    const offsetMs = date.getTimezoneOffset() * 60_000;
    return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
  };

  const openEditLog = (log: FlightLog) => {
    setEditError('');
    setSaveFeedback('');
    setActionLog(null);
    setEditingLog(log);
    setEditForm({
      start_time: toDateTimeLocal(log.start_time),
      end_time: toDateTimeLocal(log.end_time),
      start_tach: log.start_tach.toFixed(1),
      end_tach: log.end_tach.toFixed(1),
      flight_duration: log.flight_duration.toFixed(2),
      dual_time: log.dual_time.toFixed(1),
      solo_time: log.solo_time.toFixed(1),
      landings: String(log.landings || 0),
      payment_type: log.payment_type || '',
      observations: log.observations || '',
    });
  };

  const handleEditDurationChange = (value: string) => {
    if (!editingLog || !editForm) return;
    const duration = Number(value);
    if (!Number.isFinite(duration) || duration < 0) {
      setEditForm({ ...editForm, flight_duration: value });
      return;
    }
    const currentSolo = Number(editForm.solo_time || 0);
    const allocation = editingLog.instructor_id && currentSolo <= duration
      ? updateFlightTimeAllocation({
          durationHours: duration,
          changedField: 'soloTime',
          value: currentSolo,
        })
      : defaultFlightTimeAllocation(duration, Boolean(editingLog.instructor_id || editingLog.external_instructor_name));
    setEditForm({
      ...editForm,
      flight_duration: value,
      dual_time: allocation.dualTime.toFixed(1),
      solo_time: allocation.soloTime.toFixed(1),
    });
  };

  const handleEditAllocatedTimeChange = (
    changedField: 'dualTime' | 'soloTime',
    value: string,
  ) => {
    if (!editForm) return;
    const allocation = updateFlightTimeAllocation({
      durationHours: Number(editForm.flight_duration || 0),
      changedField,
      value: value === '' ? 0 : Number(value),
    });
    setEditForm({
      ...editForm,
      dual_time: allocation.dualTime.toFixed(1),
      solo_time: allocation.soloTime.toFixed(1),
    });
  };

  const handleDeleteLog = async (log: FlightLog) => {
    if (!log.xero_linked) {
      if (!window.confirm('Delete this flight log?')) return;
      const { error: deleteError } = await deleteFlightLog(log.id, { xeroMode: 'crm-only' });
      if (deleteError) {
        toast.error(deleteError);
        return;
      }
      setActionLog(null);
      await fetchFlightLogs();
      toast.success('Flight log deleted');
      return;
    }
    const impact = await getFlightLogDeleteImpact(log.id);
    const xeroMode: 'auto' | 'void-delete' | 'credit-note' | 'crm-only' = impact.requiresXeroAction
      ? impact.recommendedAction
      : 'crm-only';
    const confirmMessage = impact.requiresXeroAction
      ? impact.recommendedAction === 'credit-note'
        ? `${impact.summary}\n\n${impact.detail}\n\nA reversing credit note will be created in Xero before the CRM record is removed.${impact.hasStripePayments ? '\n\nAdmin note: This reverses the accounting in Xero but does not refund the card automatically.' : ''}\n\nContinue?`
        : `${impact.summary}\n\n${impact.detail}\n\nThe Xero invoice will be voided or deleted before the CRM record is removed.\n\nContinue?`
      : 'Delete this flight log?';

    if (!window.confirm(confirmMessage)) return;

    const { error: deleteError } = await deleteFlightLog(log.id, { xeroMode });

    if (deleteError) {
      toast.error(deleteError);
      return;
    }

    setActionLog(null);
    await fetchFlightLogs();
    toast.success(impact.requiresXeroAction ? 'Flight log reversed in Xero and removed from the CRM' : 'Flight log deleted');
  };

  const handleSaveLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLog || !editForm || saving.current) return;
    setEditError('');
    const reportError = (message: string) => {
      if (isQuickView) setEditError(message);
      else toast.error(message);
    };
    if (!validDateTimeRange(editForm.start_time, editForm.end_time)) {
      reportError('Enter valid start and end times, with the end after the start');
      return;
    }

    const startTach = parseFloat(editForm.start_tach);
    const endTach = parseFloat(editForm.end_tach);
    const duration = parseFloat(editForm.flight_duration);
    const dualTime = parseFloat(editForm.dual_time);
    const soloTime = parseFloat(editForm.solo_time);

    if (Number.isNaN(startTach) || Number.isNaN(endTach) || endTach <= startTach) {
      reportError('End tach must be greater than start tach');
      return;
    }

    if (Number.isNaN(duration) || duration <= 0) {
      reportError('Flight duration must be positive');
      return;
    }

    const allocationError = validateFlightTimeAllocation({
      durationHours: duration,
      dualTime,
      soloTime,
      hasInstructor: Boolean(editingLog.instructor_id || editingLog.external_instructor_name),
    });
    if (allocationError) {
      reportError(allocationError);
      return;
    }

    const finishSave = async () => {
      quickView?.onSaved?.();
      if (isQuickView) {
        const savedMonth = editForm.start_time.slice(0, 7);
        setSaveFeedback(savedMonth === selectedMonth
          ? 'Flight log updated.'
          : `Flight log updated and moved to ${monthLabel.format(monthStart(savedMonth))}.`);
        logsHeading.current?.focus();
      }
      await fetchFlightLogs();
      if (!isQuickView) toast.success('Flight log updated');
    };

    saving.current = true;
    setSavingLog(true);
    try {
      if (!editingLog.xero_linked || editingLog.has_shared_charge || usesManualInvoiceReview(editingLog.start_time)) {
        const { error: updateError } = await supabase
          .from('flight_logs')
          .update({
            ...(!editingLog.has_shared_charge && {
              start_time: new Date(editForm.start_time).toISOString(),
              end_time: new Date(editForm.end_time).toISOString(),
              start_tach: startTach, end_tach: endTach, flight_duration: duration,
              duration, dual_time: dualTime, solo_time: soloTime,
            }),
            landings: parseInt(editForm.landings, 10) || 0,
            observations: editForm.observations || null,
          })
          .eq('id', editingLog.id)
          .select('id')
          .single();
        if (updateError) {
          reportError('Failed to update flight log');
          return;
        }
        const { error: trainingTimeError } = await supabase
          .from('training_records')
          .update({ dual_time_min: Math.round(dualTime * 60), solo_time_min: Math.round(soloTime * 60) })
          .eq('flight_log_id', editingLog.id);
        if (trainingTimeError) {
          toast.error('Flight log was updated, but the linked RAAus lesson time could not be refreshed');
        }
        setEditingLog(null);
        setEditForm(null);
        await finishSave();
        return;
      }

      const { data: rate, error: rateError } = editingLog.flight_type_id
        ? await supabase
          .from('aircraft_rates')
          .select('*')
          .eq('aircraft_id', editingLog.aircraft_id)
          .eq('flight_type_id', editingLog.flight_type_id)
          .maybeSingle()
        : { data: null, error: null };
      if (rateError || (!rate && (editingLog.total_cost ?? 0) > 0)) {
        reportError('Aircraft pricing could not be confirmed. Check the rate before saving this flight log.');
        return;
      }
      const recalculatedCost = calculateFlightCost({
        rate: rate ? {
          levies: editingLog.aircraft_levy_snapshot,
          chargeType: rate.charge_type,
          soloRate: parseFloat(rate.solo_rate || 0),
          dualRate: parseFloat(rate.dual_rate || 0),
          flatSurcharge: parseFloat(rate.flat_surcharge || 0),
          weekendSurcharge: parseFloat(rate.weekend_surcharge || 0),
        } : null,
        durationHours: duration,
        isDual: Boolean(editingLog.instructor_id),
        externalInstructorName: editingLog.external_instructor_name,
        legacyLoggedHours: { solo: soloTime, dual: dualTime },
        startTime: new Date(editForm.start_time).toISOString(),
        timeZone: editingLog.external_instructor_name ? 'Australia/Sydney' : undefined,
      });

      const voucherPayment = isVoucherPaymentMethod(editForm.payment_type);
      const prepaidPayment = isPrepaidPaymentMethod(editForm.payment_type);
      let prepaidBalanceAfter: number | null = null;

      if (!voucherPayment && prepaidPayment && recalculatedCost > 0) {
        const chargeUserId = editingLog.student_id;
        if (!chargeUserId) {
          reportError('Prepaid payments need a linked member on the flight log.');
          return;
        }

        const ledger = await fetchUserPrepaidLedgerBalance(chargeUserId);
        const availableCredit = Number(ledger.verifiedBalance ?? 0);
        const topUpIncrement = 1000;
        if (!ledger.xeroConnected) {
          reportError('We couldn’t confirm the prepaid balance. Refresh the balance before applying credit.');
          return;
        }
        if (availableCredit <= 0.005) {
          reportError(`Prepaid is locked until the member has positive Xero credit. Top-ups can only be made in $${topUpIncrement.toFixed(2)} increments.`);
          return;
        }

        if (availableCredit + 0.005 < recalculatedCost) {
          const requiredTopUp = Math.max(topUpIncrement, Math.ceil((recalculatedCost - availableCredit) / topUpIncrement) * topUpIncrement);
          reportError(`This member only has $${availableCredit.toFixed(2)} of Xero credit available, so prepaid cannot cover this flight. Add a $${requiredTopUp.toFixed(2)} top-up first. Top-ups can only be made in $${topUpIncrement.toFixed(2)} increments.`);
          return;
        }

        prepaidBalanceAfter = Math.round((availableCredit - recalculatedCost + Number.EPSILON) * 100) / 100;
      }

      const { error: updateError } = await supabase
        .from('flight_logs')
        .update({
          start_time: new Date(editForm.start_time).toISOString(),
          end_time: new Date(editForm.end_time).toISOString(),
          start_tach: startTach,
          end_tach: endTach,
          flight_duration: duration,
          duration,
          dual_time: dualTime,
          solo_time: soloTime,
          landings: parseInt(editForm.landings, 10) || 0,
          payment_type: editForm.payment_type || null,
          calculated_cost: recalculatedCost,
          total_cost: recalculatedCost,
          payment_status: recalculatedCost <= 0 ? 'free' : voucherPayment || prepaidPayment ? 'paid' : 'pending',
          observations: editForm.observations || null,
        })
        .eq('id', editingLog.id)
        .select('id')
        .single();

      if (updateError) {
        reportError('Failed to update flight log');
        return;
      }

      const { error: trainingTimeError } = await supabase
        .from('training_records')
        .update({ dual_time_min: Math.round(dualTime * 60), solo_time_min: Math.round(soloTime * 60) })
        .eq('flight_log_id', editingLog.id);
      if (trainingTimeError) {
        toast.error('Flight log was updated, but the linked RAAus lesson time could not be refreshed');
      }

      if (!voucherPayment && prepaidPayment) {
        const { data: charge } = await supabase
          .from('account_transactions')
          .select('id, amount, user_id')
          .eq('flight_log_id', editingLog.id)
          .eq('type', 'flight_charge')
          .maybeSingle();

        if (charge) {
          await supabase
            .from('account_transactions')
            .update({ amount: recalculatedCost, balance_after: prepaidBalanceAfter })
            .eq('id', charge.id);
        }
      }

      setEditingLog(null);
      setEditForm(null);
      await finishSave();
    } catch (error) {
      console.error('Failed to update flight log:', error);
      reportError('Failed to update flight log');
    } finally {
      saving.current = false;
      setSavingLog(false);
    }
  };

  const cancelEdit = () => {
    setEditingLog(null);
    setEditForm(null);
    requestAnimationFrame(() => logsHeading.current?.focus());
  };

  const editLogForm = editingLog && editForm && (
    <form
      onSubmit={handleSaveLog}
      onKeyDown={event => {
        if (!isQuickView || event.key !== 'Escape') return;
        event.preventDefault();
        if (!saving.current) cancelEdit();
      }}
      className={`w-full min-w-0 max-w-2xl rounded-lg border border-gray-200 bg-white dark:border-slate-700 dark:bg-slate-900 ${isQuickView ? '' : 'shadow-xl'}`}
    >
      <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
        <div>
          <h2 ref={editTitle} tabIndex={-1} className="text-lg font-semibold text-gray-900 dark:text-slate-100">Edit Flight Log</h2>
          <BookingHistoryButton bookingId={editingLog.booking_id} flightLogId={editingLog.id} />
          <p className="text-sm text-gray-500">
            {registration} · {isQuickView ? editingLog.student_name : <StudentFileLink studentId={editingLog.student_profile_id} name={editingLog.student_name} />}
          </p>
        </div>
        <button
          type="button"
          onClick={cancelEdit}
          disabled={savingLog}
          aria-label="Close flight log editor"
          className="rounded-md p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-2">
        <label className="text-sm font-medium text-gray-700 dark:text-slate-200">
          Start time
          <input
            type="datetime-local"
            disabled={editingLog.has_shared_charge}
            value={editForm.start_time}
            onChange={(e) => setEditForm({ ...editForm, start_time: e.target.value })}
            className="mt-1 min-w-0 w-full rounded-md border border-gray-300 bg-white dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            required
          />
        </label>
        <label className="text-sm font-medium text-gray-700 dark:text-slate-200">
          End time
          <input
            type="datetime-local"
            disabled={editingLog.has_shared_charge}
            value={editForm.end_time}
            onChange={(e) => setEditForm({ ...editForm, end_time: e.target.value })}
            className="mt-1 min-w-0 w-full rounded-md border border-gray-300 bg-white dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            required
          />
        </label>
        <label className="text-sm font-medium text-gray-700 dark:text-slate-200">
          Start tach
          <input
            type="number"
            step="0.1"
            disabled={editingLog.has_shared_charge}
            value={editForm.start_tach}
            onChange={(e) => setEditForm({ ...editForm, start_tach: e.target.value })}
            className="mt-1 min-w-0 w-full rounded-md border border-gray-300 bg-white dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            required
          />
        </label>
        <label className="text-sm font-medium text-gray-700 dark:text-slate-200">
          End tach
          <input
            type="number"
            step="0.1"
            disabled={editingLog.has_shared_charge}
            value={editForm.end_tach}
            onChange={(e) => setEditForm({ ...editForm, end_tach: e.target.value })}
            className="mt-1 min-w-0 w-full rounded-md border border-gray-300 bg-white dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            required
          />
        </label>
        <label className="text-sm font-medium text-gray-700 dark:text-slate-200">
          Duration
          <input
            type="number"
            step="0.1"
            disabled={editingLog.has_shared_charge}
            value={editForm.flight_duration}
            onChange={(e) => handleEditDurationChange(e.target.value)}
            className="mt-1 min-w-0 w-full rounded-md border border-gray-300 bg-white dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            required
          />
        </label>
        <label className="text-sm font-medium text-gray-700 dark:text-slate-200">
          Student dual time
          <input
            type="number"
            min="0"
            step="0.1"
            value={editForm.dual_time}
            onChange={(e) => handleEditAllocatedTimeChange('dualTime', e.target.value)}
            disabled={editingLog.has_shared_charge || !editingLog.instructor_id}
            className="mt-1 min-w-0 w-full rounded-md border border-gray-300 bg-white dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-500"
            required
          />
        </label>
        <label className="text-sm font-medium text-gray-700 dark:text-slate-200">
          Student solo / PIC time
          <input
            type="number"
            min="0"
            step="0.1"
            value={editForm.solo_time}
            onChange={(e) => handleEditAllocatedTimeChange('soloTime', e.target.value)}
            disabled={editingLog.has_shared_charge || !editingLog.instructor_id}
            className="mt-1 min-w-0 w-full rounded-md border border-gray-300 bg-white dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-500"
            required
          />
        </label>
        <label className="text-sm font-medium text-gray-700 dark:text-slate-200">
          Landings
          <input
            type="number"
            min="0"
            value={editForm.landings}
            onChange={(e) => setEditForm({ ...editForm, landings: e.target.value })}
            className="mt-1 min-w-0 w-full rounded-md border border-gray-300 bg-white dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </label>
        {editingLog.xero_linked && !editingLog.has_shared_charge && !usesManualInvoiceReview(editingLog.start_time) && <label className="text-sm font-medium text-gray-700 dark:text-slate-200">
          Payment Method
          <input
            type="text"
            value={editForm.payment_type}
            onChange={(e) => setEditForm({ ...editForm, payment_type: e.target.value })}
            className="mt-1 min-w-0 w-full rounded-md border border-gray-300 bg-white dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </label>}
        <label className="text-sm font-medium text-gray-700 md:col-span-2">
          Observation
          <textarea
            aria-label="Observation"
            value={editForm.observations}
            onChange={(e) => setEditForm({ ...editForm, observations: e.target.value })}
            rows={3}
            className="mt-1 min-w-0 w-full rounded-md border border-gray-300 bg-white dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </label>
      </div>

      <div className="px-4 pb-3 empty:hidden">
        <FlightLogPaymentDetails key={editingLog.id} flightLogId={editingLog.id} startTime={editingLog.start_time}
          studentId={editingLog.student_id} voucherBooking={editingLog.voucher_booking} />
      </div>
      {editError && <p role="alert" className="mx-4 mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{editError}</p>}
      <div className="flex justify-end gap-2 border-t border-gray-200 px-4 py-3 dark:border-slate-700">
        <button
          type="button"
          onClick={cancelEdit}
          disabled={savingLog}
          className="rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={savingLog}
          className="rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {savingLog ? 'Saving...' : 'Save changes'}
        </button>
      </div>
    </form>
  );

  if (isQuickView) {
    const monthLoading = loading || loadedMonth !== selectedMonth;
    const nextMonth = shiftMonth(selectedMonth, 1);
    const selectedMonthName = monthLabel.format(monthStart(selectedMonth));
    const visibleLogs = monthLoading || error ? [] : flightLogs;

    return (
      <div>
        <h3 ref={logsHeading} tabIndex={-1} className="sr-only">Flight logs for {selectedMonthName}</h3>
        {editLogForm || <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
              Month
              <input
                type="month"
                placeholder="YYYY-MM"
                min="1900-01"
                max={currentMonth}
                value={monthInput}
                onChange={event => changeMonth(event.target.value)}
                onBlur={() => setMonthInput(selectedMonth)}
                className="mt-1 block min-h-11 min-w-0 max-w-full rounded-lg border border-slate-300 bg-white px-2 text-sm font-medium text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
              />
            </label>
            <div className="flex items-center gap-2">
              {selectedMonth !== currentMonth && <button type="button" onClick={() => changeMonth(currentMonth)} className="min-h-11 px-2 text-sm font-semibold text-blue-700 dark:text-blue-300">This month</button>}
              <button type="button" aria-label="Previous month" disabled={selectedMonth <= '1900-01'} onClick={() => changeMonth(shiftMonth(selectedMonth, -1))} className="grid h-11 w-11 place-items-center rounded-lg border border-slate-300 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-600 dark:hover:bg-slate-800"><ChevronLeft className="h-5 w-5" aria-hidden="true" /></button>
              <button type="button" aria-label="Next month" disabled={nextMonth > currentMonth} onClick={() => changeMonth(nextMonth)} className="grid h-11 w-11 place-items-center rounded-lg border border-slate-300 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-600 dark:hover:bg-slate-800"><ChevronRight className="h-5 w-5" aria-hidden="true" /></button>
            </div>
          </div>
          {saveFeedback && <p role="status" className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">{saveFeedback}</p>}
          <p aria-live="polite" className="mt-3 flex flex-wrap items-center gap-x-2 text-sm text-slate-600 dark:text-slate-300">
            {monthLoading ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Loading flight logs…</> :
              !error && <span>{visibleLogs.length} {visibleLogs.length === 1 ? 'flight' : 'flights'} · {visibleLogs.reduce((sum, log) => sum + (log.flight_duration || 0), 0).toFixed(1)} h</span>}
          </p>
          {!monthLoading && error && <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">
            Flight logs could not be loaded. <button type="button" className="font-semibold underline" onClick={() => void fetchFlightLogs()}>Try again</button>
          </p>}
          {!monthLoading && !error && paymentError && <p role="status" className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            Some payment details could not be loaded. <button type="button" className="font-semibold underline" onClick={() => void fetchFlightLogs()}>Try again</button>
          </p>}
          {!monthLoading && !error && !visibleLogs.length && <p className="mt-3 rounded-xl bg-slate-50 p-4 text-sm text-slate-600 dark:bg-slate-800 dark:text-slate-300">No flight logs for this month.</p>}
          {!!visibleLogs.length && <ul className="mt-3 divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-700 dark:border-slate-700">
            {visibleLogs.map(log => {
              const starts = new Date(log.start_time);
              const ends = new Date(log.end_time);
              const when = `${dateLabel.format(starts)} · ${clockLabel.format(starts)}–${starts.toDateString() !== ends.toDateString() ? dateLabel.format(ends) + ' ' : ''}${clockLabel.format(ends)}`;
              return <li key={log.id} className="flex items-start justify-between gap-3 px-3 py-3 sm:px-4">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-300">{when}</p>
                  <p className="mt-1 break-words text-sm font-semibold">{log.student_name}</p>
                  <p className="mt-0.5 break-words text-xs text-slate-600 dark:text-slate-300">
                    {[log.instructor_name ? `Instructor: ${log.instructor_name}` : 'Solo',
                      Number.isFinite(log.flight_duration) ? `${log.flight_duration.toFixed(1)} h` : null,
                      log.hobbs_end != null ? `Airswitch: ${log.hobbs_end.toFixed(1)}` : null].filter(Boolean).join(' · ')}
                  </p>
                  <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums">
                    <div><dt className="text-slate-600 dark:text-slate-300">Start tach</dt><dd className="font-semibold">{Number.isFinite(log.start_tach) ? log.start_tach.toFixed(1) : '—'}</dd></div>
                    <div><dt className="text-slate-600 dark:text-slate-300">End tach</dt><dd className="font-semibold">{Number.isFinite(log.end_tach) ? log.end_tach.toFixed(1) : '—'}</dd></div>
                    <div><dt className="text-slate-600 dark:text-slate-300">Landings</dt><dd className="font-semibold">{log.landings}</dd></div>
                  </dl>
                  {(canViewAllPayments || (ownBillingId && log.student_id === ownBillingId)) && (log.has_shared_charge
                    ? <p className="text-sm text-slate-600 dark:text-slate-300">{canViewAllPayments
                      ? 'Shared flight charge. View payer invoices in Financial Dashboard.'
                      : 'Shared flight charge. View your invoice in Billing.'}</p>
                    : <AircraftFlightLogPayment payment={log.recorded_payment} receipts={log.recorded_receipts} />)}
                  {log.observations && <p className="mt-1 line-clamp-2 break-words text-xs text-slate-600 dark:text-slate-300">{log.observations}</p>}
                </div>
                <button type="button" aria-label={`Edit flight log for ${log.student_name}, ${when}`} onClick={() => openEditLog(log)} className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-blue-700 hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-slate-800">
                  <Pencil className="h-4 w-4" aria-hidden="true" />Edit
                </button>
              </li>;
            })}
          </ul>}
        </>}
      </div>
    );
  }

  if (loading) return <PortalSectionLoader message="Loading aircraft flight logs" />;

  if (error) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-red-500">Error: {error}</div>
      </div>
    );
  }

  if (!registration) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-gray-500">Aircraft not found</div>
      </div>
    );
  }

  const filteredLogs = flightLogs.filter(log => {
    const logMonth = toLogbookDateKey(log.start_time).slice(0, 7);
    return logMonth === selectedMonth;
  });

  const totalFlightHours = filteredLogs.reduce((sum, log) => sum + log.flight_duration, 0);
  const totalLandings = filteredLogs.reduce((sum, log) => sum + log.landings, 0);
  const totalRevenue = filteredLogs.reduce((sum, log) => sum + (log.total_cost ?? 0), 0);

  const availableMonths = Array.from(
    new Set(
      flightLogs.map(log => toLogbookDateKey(log.start_time).slice(0, 7))
    )
  ).sort().reverse();

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center space-x-3">
          {!embedded && (
            <button
              onClick={() => navigate('/aircraft')}
              className="p-2 hover:bg-gray-100 rounded-lg transition-colors"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
          )}
          <div>
            <h1 className="text-xl font-bold text-gray-900 flex items-center">
              <Plane className="h-5 w-5 mr-2 text-blue-600" />
              Aircraft flight log for {registration}
            </h1>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-4">
        <div className="flex items-center justify-between mb-3">
          <div className="text-sm text-gray-600">
            Below, the logs for
          </div>
          <div className="flex items-center space-x-2">
            <SearchableSelect
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="text-sm border border-gray-300 rounded px-2 py-1"
            >
              {availableMonths.map(month => {
                const [year, monthNum] = month.split('-');
                const date = new Date(parseInt(year), parseInt(monthNum) - 1);
                const monthName = date.toLocaleDateString('en-US', { month: 'long' });
                return (
                  <option key={month} value={month}>
                    {monthName} {year}
                  </option>
                );
              })}
            </SearchableSelect>
          </div>
        </div>

        {filteredLogs.length === 0 ? (
          <div className="py-8 text-center text-gray-500 text-sm">
            No flight logs found for this period
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-[900px] w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200 bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                  <th className="px-3 py-2 text-left font-semibold">Date / Time</th>
                  <th className="px-3 py-2 text-left font-semibold">Crew</th>
                  <th className="px-3 py-2 text-left font-semibold">Flight</th>
                  <th className="px-3 py-2 text-left font-semibold">Notes / Aircraft</th>
                  <th className="px-3 py-2 text-left font-semibold">Tach</th>
                  <th className="px-3 py-2 text-right font-semibold">Billing</th>
                </tr>
              </thead>
              <tbody>
                {filteredLogs.map((log, index) => {
                  const startDate = new Date(log.start_time);
                  const endDate = new Date(log.end_time);
                  const isAlternateRow = index % 2 === 1;
                  const timeRange = `${startDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} - ${endDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
                  const aircraftDetails = [
                    log.aircraft_condition ? `Condition: ${log.aircraft_condition}` : null,
                    log.hobbs_start != null || log.hobbs_end != null ? `Airswitch: ${log.hobbs_start ?? '–'}-${log.hobbs_end ?? '–'}` : null,
                    log.fuel_start != null || log.fuel_end != null ? `Fuel: ${log.fuel_start ?? '–'}-${log.fuel_end ?? '–'}` : null,
                    log.fuel_added != null ? `Fuel added: ${log.fuel_added}${log.fuel_type ? ` ${log.fuel_type}` : ''}` : null,
                    log.oil_start != null || log.oil_end != null ? `Oil: ${log.oil_start ?? '–'}-${log.oil_end ?? '–'}` : null,
                    log.oil_added != null ? `Oil added: ${log.oil_added}` : null,
                    log.maintenance_notes ? `Mx: ${log.maintenance_notes}` : null,
                  ].filter((detail): detail is string => Boolean(detail));
                  const aircraftDetailSummary = aircraftDetails.join(' | ');

                  return (
                    <tr
                      key={log.id}
                      className={`group border-b border-gray-100 cursor-pointer transition-colors hover:bg-blue-50 ${isAlternateRow ? 'bg-slate-50' : 'bg-white'}`}
                      onClick={() => setActionLog(log)}
                      title="Click to edit or delete this log"
                    >
                      <td className="px-3 py-2 align-top">
                        <div className="flex items-center gap-1.5 font-semibold text-gray-900">
                          <Calendar className="h-3.5 w-3.5 text-gray-400" />
                          <span>{startDate.toLocaleDateString('en-GB')}</span>
                        </div>
                        <div className="mt-0.5 text-xs text-gray-500">{timeRange}</div>
                        {startDate.toDateString() !== endDate.toDateString() && (
                          <div className="text-xs text-gray-400">Ends {endDate.toLocaleDateString('en-GB')}</div>
                        )}
                      </td>
                      <td className="px-3 py-2 align-top">
                        <div className="font-medium text-gray-900">
                          <StudentFileLink studentId={log.student_profile_id} name={log.student_name} />
                        </div>
                        <div className="mt-0.5 text-xs text-gray-500">
                          {log.instructor_name ? log.instructor_name : 'Solo / no instructor'}
                        </div>
                      </td>
                      <td className="px-3 py-2 align-top">
                        <div className="font-medium text-gray-900">{log.flight_type_name || (
                          log.dual_time > 0 && log.solo_time > 0 ? 'Dual / solo flight'
                            : log.dual_time > 0 ? 'Dual flight'
                            : log.solo_time > 0 ? 'Solo flight' : 'Flight'
                        )}</div>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          <span className="rounded bg-blue-50 px-1.5 py-0.5 text-xs font-medium text-blue-700">
                            {log.flight_duration.toFixed(1)} hr
                          </span>
                          {log.dual_time > 0 && <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-xs font-medium text-emerald-700">
                            Dual {log.dual_time.toFixed(1)}
                          </span>}
                          {log.solo_time > 0 && <span className="rounded bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-700">
                            Solo {log.solo_time.toFixed(1)}
                          </span>}
                          <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-xs font-medium text-emerald-700">
                            {log.landings} landing{log.landings === 1 ? '' : 's'}
                          </span>
                        </div>
                      </td>
                      <td className="px-3 py-2 align-top">
                        <div className="max-w-md text-gray-700">
                          {log.observations ? (
                            <div className="line-clamp-1">{log.observations}</div>
                          ) : (
                            <span className="text-xs text-gray-400">No observations</span>
                          )}
                        </div>
                        {aircraftDetailSummary && (
                          <div className="mt-0.5 max-w-md truncate text-xs text-gray-500" title={aircraftDetailSummary}>
                            {aircraftDetailSummary}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 align-top">
                        <div className="font-mono text-sm font-semibold text-gray-900">
                          {log.start_tach.toFixed(1)} - {log.end_tach.toFixed(1)}
                        </div>
                        <div className="mt-0.5 text-xs text-gray-500">Tach +{log.flight_duration.toFixed(1)}</div>
                      </td>
                      <td className="px-3 py-2 text-right align-top">
                        {log.xero_linked && log.total_cost !== null ? <>
                          <div className="font-semibold text-gray-900">AUD{log.total_cost.toFixed(2)}</div>
                          <div className="mt-0.5 text-xs text-gray-500">{log.payment_type || 'No payment method'}</div>
                        </> : <div className="text-xs font-semibold text-amber-700">{log.xero_linked ? 'Cost unavailable' : 'No linked Xero contact'}</div>}
                        <div className="mt-1 text-xs text-blue-600 opacity-0 transition-opacity group-hover:opacity-100">
                          Click for actions
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-4">
        <div className="grid grid-cols-3 gap-4 text-sm">
          <div>
            <p className="text-gray-600">Total Flight Hours</p>
            <p className="text-lg font-bold text-gray-900">{totalFlightHours.toFixed(2)}</p>
          </div>
          <div>
            <p className="text-gray-600">Total Landings</p>
            <p className="text-lg font-bold text-gray-900">{totalLandings}</p>
          </div>
          <div>
            <p className="text-gray-600">Total Revenue</p>
            <p className="text-lg font-bold text-gray-900">AUD{totalRevenue.toFixed(2)}</p>
          </div>
        </div>
      </div>

      {actionLog && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4"
          onClick={() => setActionLog(null)}
        >
          <div
            className="w-full max-w-xs rounded-lg border border-gray-200 bg-white p-2 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-3 py-2 border-b border-gray-100">
              <p className="text-sm font-semibold text-gray-900">
                {new Date(actionLog.start_time).toLocaleDateString('en-GB')} flight log
              </p>
              <p className="text-xs text-gray-500">
                <StudentFileLink studentId={actionLog.student_profile_id} name={actionLog.student_name} />
                {actionLog.instructor_name ? ` / ${actionLog.instructor_name}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => openEditLog(actionLog)}
              className="mt-1 flex w-full items-center rounded-md px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50"
            >
              <Pencil className="mr-2 h-4 w-4 text-gray-400" />
              Edit log
            </button>
            <button
              type="button"
              onClick={() => handleDeleteLog(actionLog)}
              className="flex w-full items-center rounded-md px-3 py-2 text-left text-sm text-red-600 hover:bg-red-50"
            >
              <Trash2 className="mr-2 h-4 w-4" />
              Delete log
            </button>
          </div>
        </div>
      )}

      {editLogForm && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:items-center">{editLogForm}</div>
      )}
    </div>
  );
}
