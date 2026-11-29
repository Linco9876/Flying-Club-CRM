import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { useSafetySettings } from './useSafetySettings';
import toast from 'react-hot-toast';
import { usePageLoadState } from '../context/PageLoadContext';
import { useLatestEffect } from './useLatestEffect';
import { normaliseSafetyOccurrenceTimestamp } from '../utils/safetyReportDateTime';
import { loadPagedQuery } from '../utils/trainingRecordQueries';

export type SafetyReportType = 'incident' | 'hazard' | 'risk_assessment' | 'near_miss' | 'accident';
export type SafetyReportSeverity = 'low' | 'medium' | 'high' | 'critical';
export type SafetyReportStatus = 'open' | 'under_review' | 'closed';

export interface SafetyReport {
  id: string;
  reporterId: string;
  reporterName: string;
  categoryId?: string;
  categoryName?: string;
  aircraftId?: string;
  aircraftRegistration?: string;
  reportType: SafetyReportType;
  severity: SafetyReportSeverity;
  title: string;
  description: string;
  location?: string;
  occurrenceAt?: Date;
  phaseOfFlight?: string;
  witnesses?: string;
  immediateActions?: string;
  correctiveAction?: string;
  injuryReported: boolean;
  damageReported: boolean;
  reportableToAuthority: boolean;
  involvedUserIds: string[];
  status: SafetyReportStatus;
  assignedTo?: string;
  closedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
  revision: number;
}

export interface CreateSafetyReportData {
  categoryId?: string;
  reportType: SafetyReportType;
  severity: SafetyReportSeverity;
  title: string;
  description: string;
  location?: string;
  occurrenceAt?: string;
  occurrenceTimeZone?: string;
  aircraftId?: string;
  phaseOfFlight?: string;
  witnesses?: string;
  immediateActions?: string;
  correctiveAction?: string;
  injuryReported?: boolean;
  damageReported?: boolean;
  reportableToAuthority?: boolean;
  involvedUserIds?: string[];
}

interface UseSafetyReportsOptions {
  enabled?: boolean;
  participateInPageLoad?: boolean;
}

export const useSafetyReports = (options?: UseSafetyReportsOptions) => {
  const { user } = useAuth();
  const enabled = options?.enabled ?? true;
  const [reports, setReports] = useState<SafetyReport[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const participateInPageLoad = options?.participateInPageLoad ?? true;
  const { settings, categories } = useSafetySettings({
    enabled,
    participateInPageLoad: enabled && participateInPageLoad,
  });

  usePageLoadState(
    enabled && participateInPageLoad && loading,
    'Loading safety',
    'Preparing safety reports, involved members and incident status...'
  );

  const fetchReports = async () => {
    try {
      setLoading(true);
      const { data, error } = await loadPagedQuery((from, to) =>
        supabase.rpc('list_visible_safety_reports').range(from, to));

      if (error) throw error;
      const mappedReports = (data || []).map((report: any) => ({
        id: report.id,
        reporterId: report.reporter_id || (report.is_own_report ? user?.id : '') || '',
        reporterName: report.reporter?.name || '',
        categoryId: report.category_id || undefined,
        categoryName: report.category?.name || undefined,
        aircraftId: report.aircraft_id || undefined,
        aircraftRegistration: report.aircraft?.registration || undefined,
        reportType: report.report_type,
        severity: report.severity,
        title: report.title,
        description: report.description,
        location: report.location || undefined,
        occurrenceAt: report.occurrence_at ? new Date(report.occurrence_at) : undefined,
        phaseOfFlight: report.phase_of_flight || undefined,
        witnesses: report.witnesses || undefined,
        immediateActions: report.immediate_actions || undefined,
        correctiveAction: report.corrective_action || undefined,
        injuryReported: report.injury_reported ?? false,
        damageReported: report.damage_reported ?? false,
        reportableToAuthority: report.reportable_to_authority ?? false,
        involvedUserIds: report.involved_user_ids || [],
        status: report.status,
        assignedTo: report.assigned_to || undefined,
        closedAt: report.closed_at ? new Date(report.closed_at) : undefined,
        createdAt: new Date(report.created_at),
        updatedAt: new Date(report.updated_at),
        revision: report.revision ?? 0
      }));

      setReports(mappedReports);
      setError(null);
    } catch (caught) {
      console.error('Error fetching safety reports:', caught);
      setReports([]);
      setError(caught instanceof Error ? caught.message : 'Safety reports could not be loaded');
      toast.error('Failed to load safety reports');
    } finally {
      setLoading(false);
    }
  };

  useLatestEffect(() => {
    if (!enabled) {
      setReports([]);
      setLoading(false);
      setError(null);
      return;
    }
    fetchReports();
  }, [enabled, user?.id, user?.role]);

  const createReport = async (report: CreateSafetyReportData, uploadsPending = false) => {
    if (!user) throw new Error('You must be signed in to submit a report');
    const category = categories.find(item => item.id === report.categoryId);
    const assignedTo = settings.autoAssignIncidents
      ? category?.defaultAssignee || settings.defaultSafetyOfficer
      : null;
    const id = crypto.randomUUID();
    const { error } = await supabase.from('safety_reports').insert({
      id,
      uploads_pending: uploadsPending,
      reporter_id: user.id,
      category_id: report.categoryId || null,
      report_type: report.reportType,
      severity: report.severity,
      title: report.title,
      description: report.description,
      location: report.location || null,
      occurrence_at: normaliseSafetyOccurrenceTimestamp(
        report.occurrenceAt,
        report.occurrenceTimeZone,
      ) || null,
      aircraft_id: report.aircraftId || null,
      phase_of_flight: report.phaseOfFlight || null,
      witnesses: report.witnesses || null,
      immediate_actions: report.immediateActions || null,
      corrective_action: report.correctiveAction || null,
      injury_reported: report.injuryReported ?? false,
      damage_reported: report.damageReported ?? false,
      reportable_to_authority: report.reportableToAuthority ?? false,
      involved_user_ids: report.involvedUserIds || [],
      assigned_to: assignedTo
    });
    if (error) throw error;
    await fetchReports();
    toast.success('Safety report submitted');
    return id;
  };

  const saveChanges = async (id: string, revision: number, changes: Record<string, unknown>) => {
    const { data, error } = await supabase.from('safety_reports').update(changes)
      .eq('id', id).eq('revision', revision).select('id').maybeSingle();
    if (error) throw error;
    if (!data) throw new Error('This report has changed or you no longer have permission to edit it. Reopen the report before saving.');
    await fetchReports();
    toast.success('Safety report updated; changes saved to audit history');
  };

  const updateReport = async (report: SafetyReport, input: CreateSafetyReportData, assignedTo: string) => {
    await saveChanges(report.id, report.revision, {
      category_id: input.categoryId || null, report_type: input.reportType,
      severity: input.severity, title: input.title.trim(), description: input.description.trim(),
      location: input.location || null,
      occurrence_at: normaliseSafetyOccurrenceTimestamp(input.occurrenceAt, input.occurrenceTimeZone) || null,
      aircraft_id: input.aircraftId || null, phase_of_flight: input.phaseOfFlight || null,
      witnesses: input.witnesses || null, immediate_actions: input.immediateActions || null,
      corrective_action: input.correctiveAction || null, injury_reported: input.injuryReported ?? false,
      damage_reported: input.damageReported ?? false, reportable_to_authority: input.reportableToAuthority ?? false,
      involved_user_ids: input.involvedUserIds || [], assigned_to: assignedTo.trim() || null,
    });
  };

  const updateStatus = async (id: string, status: SafetyReportStatus) => {
    const report = reports.find(item => item.id === id);
    if (!report) throw new Error('Reopen the report before updating it.');
    await saveChanges(id, report.revision, {
      status, closed_at: status === 'closed' ? new Date().toISOString() : null,
    });
  };

  return { reports, loading, error, createReport, updateReport, updateStatus, refetch: fetchReports };
};
