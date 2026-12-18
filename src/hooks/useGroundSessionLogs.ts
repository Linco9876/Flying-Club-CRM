import { loadPagedQuery } from '../utils/trainingRecordQueries';
import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { GroundSessionLog } from '../types';
import { useLatestEffect } from './useLatestEffect';
import { useFinancialProviders } from '../context/financialProviderState';
import { shouldCaptureFinancialDetails } from '../utils/financialProviderPresentation';

export interface CreateGroundSessionLogData {
  booking_id?: string;
  student_id: string;
  instructor_id: string;
  start_time: string;
  end_time: string;
  duration_hours: number;
  flight_type_id?: string;
  expected_charge?: number;
  description_option_id?: string;
  description_text?: string;
  notes?: string;
}

const mapLog = (row: any): GroundSessionLog => ({
  id: row.id,
  bookingId: row.booking_id || undefined,
  studentId: row.student_id,
  instructorId: row.instructor_id,
  startTime: row.start_time,
  endTime: row.end_time,
  durationHours: Number(row.duration_hours || 0),
  flightTypeId: row.flight_type_id || undefined,
  paymentType: row.payment_type || '',
  descriptionOptionId: row.description_option_id || undefined,
  descriptionText: row.description_text || undefined,
  notes: row.notes || undefined,
  calculatedCost: Number(row.calculated_cost || 0),
  paymentStatus: row.payment_status || 'pending',
  financialCaptureSuppressed: Boolean(row.financial_capture_suppressed),
  invoiceApproved: Boolean(row.invoice_approval),
  xeroInvoiceId: row.xero_invoice_id || null,
  xeroInvoiceNumber: row.xero_invoice_number || null,
  xeroInvoiceStatus: row.xero_invoice_status || null,
  xeroSyncStatus: row.xero_sync_status || null,
  xeroSyncError: row.xero_sync_error || null,
});

const roundUpToQuarterHour = (hours: number) => {
  if (!Number.isFinite(hours) || hours <= 0) return 0.25;
  return Math.max(0.25, Math.ceil((hours - Number.EPSILON) * 4) / 4);
};

export const useGroundSessionLogs = (bookingId?: string, { loadList = true, loadFinancialProviders = true } = {}) => {
  const { capabilities: financialProviders } = useFinancialProviders(loadFinancialProviders);
  const financialCaptureEnabled = shouldCaptureFinancialDetails(financialProviders);
  const [logs, setLogs] = useState<GroundSessionLog[]>([]);
  const [loading, setLoading] = useState(loadList);

  const fetchLogs = async () => {
    if (!loadList) {
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      let query = supabase
        .from('ground_session_logs')
        .select('*')
        .order('start_time', { ascending: false });

      if (bookingId) {
        query = query.eq('booking_id', bookingId);
      }

      const { data, error } = await loadPagedQuery((from, to) => query.order('id').range(from, to));
      if (error) throw error;
      setLogs((data || []).map(mapLog));
    } catch (error) {
      console.error('Error loading ground session logs:', error);
    } finally {
      setLoading(false);
    }
  };

  useLatestEffect(() => {
    void fetchLogs();
  }, [bookingId, loadList]);

  const createGroundSessionLog = async (logData: CreateGroundSessionLogData) => {
    try {
      const { data: authData } = await supabase.auth.getUser();
      const currentUser = authData.user;
      if (!currentUser) throw new Error('User not authenticated');

      const { expected_charge, ...session } = logData;
      const { data, error } = await supabase
        .from('ground_session_logs')
        .insert({
          ...session,
          duration_hours: roundUpToQuarterHour(logData.duration_hours),
          flight_type_id: financialCaptureEnabled ? session.flight_type_id || null : null,
          calculated_cost: financialCaptureEnabled ? expected_charge : null,
          financial_capture_suppressed: !financialCaptureEnabled,
          created_by: currentUser.id,
        })
        .select('*')
        .single();

      if (error?.code === '23505') throw new Error('This booking already has a ground session log. Open the existing log to review it.');
      if (error) throw error;

      if (logData.booking_id) {
        const { error: bookingError } = await supabase
          .from('bookings')
          .update({
            ground_session_logged: true,
            status: 'confirmed',
            approved_by: currentUser.id,
            approved_at: new Date().toISOString(),
          })
          .eq('id', logData.booking_id);

        if (bookingError) {
          console.error('Failed to update booking after ground session log:', bookingError);
        }
      }

      await fetchLogs();
      return { data: mapLog(data), error: null };
    } catch (error) {
      const message = error && typeof error === 'object' && 'message' in error ? String(error.message) : 'Failed to create ground session log';
      console.error('Error creating ground session log:', error);
      return { data: null, error: message };
    }
  };

  const updateGroundSessionLog = async (id: string, updates: Partial<CreateGroundSessionLogData>) => {
    try {
      const current = logs.find(log => log.id === id);
      const nextDuration = roundUpToQuarterHour(Number(updates.duration_hours ?? current?.durationHours ?? 0));
      if (current?.invoiceApproved || current?.xeroInvoiceId) {
        throw new Error('This charge has been approved. Review the invoice before changing the billed log.');
      }
      const { expected_charge, ...session } = updates;
      const captureCharge = current ? !current.financialCaptureSuppressed : financialCaptureEnabled;
      if (!captureCharge) delete session.flight_type_id;
      const { error } = await supabase
        .from('ground_session_logs')
        .update({
          ...session,
          duration_hours: nextDuration,
          ...(captureCharge && {
            flight_type_id: session.flight_type_id || null,
            calculated_cost: expected_charge,
          }),
        })
        .eq('id', id);

      if (error) throw error;
      await fetchLogs();
      return { data: { id }, error: null };
    } catch (error) {
      const message = error && typeof error === 'object' && 'message' in error ? String(error.message) : 'Failed to update ground session log';
      console.error('Error updating ground session log:', error);
      return { data: null, error: message };
    }
  };

  const deleteGroundSessionLog = async (id: string) => {
    try {
      const { data: logRow, error: fetchError } = await supabase
        .from('ground_session_logs')
        .select('id, booking_id, xero_invoice_id')
        .eq('id', id)
        .maybeSingle();

      if (fetchError) throw fetchError;
      if (logRow?.xero_invoice_id) {
        throw new Error('This ground session has already been synced to Xero. Edit it instead of deleting it.');
      }

      const { error } = await supabase
        .from('ground_session_logs')
        .delete()
        .eq('id', id);

      if (error) throw error;

      if (logRow?.booking_id) {
        await supabase
          .from('bookings')
          .update({ ground_session_logged: false })
          .eq('id', logRow.booking_id);
      }

      await fetchLogs();
      return { error: null };
    } catch (error) {
      const message = error && typeof error === 'object' && 'message' in error ? String(error.message) : 'Failed to delete ground session log';
      console.error('Error deleting ground session log:', error);
      return { error: message };
    }
  };

  return {
    logs,
    loading,
    refetch: fetchLogs,
    createGroundSessionLog,
    updateGroundSessionLog,
    deleteGroundSessionLog,
  };
};
