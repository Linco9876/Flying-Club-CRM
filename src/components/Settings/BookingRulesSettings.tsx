import React, { useState, useEffect } from 'react';
import { Clock } from 'lucide-react';
import { useBookingRulesSettings } from '../../hooks/useSettings';
import { BookingFieldSettings } from './BookingFieldSettings';
import { CancellationReasonsSettings } from './CancellationReasonsSettings';
import { getBookingRulesValidationError } from '../../utils/bookingSettingsRules';
import { SettingsLoadError } from './SettingsLoadError';

interface BookingRulesSettingsProps {
  canEdit: boolean;
  onFormChange: () => void;
}

export const BookingRulesSettings: React.FC<BookingRulesSettingsProps> = ({ canEdit, onFormChange }) => {
  const { settings, loading, error, updateSettings, refetch } = useBookingRulesSettings();
  const [formData, setFormData] = useState({
    minBookingNoticeHours: 2,
    maxBookingAdvanceDays: 30,
    maxActiveBookingsPerMember: 0,
    maxRecurrenceOccurrences: 12,
    allowDoubleBooking: false,
    requireInstructorApproval: false,
    cancellationNoticeHours: 24,
    privateCancellationNoticeHours: 24,
    enforceMinNotice: true,
    enforceMaxAdvance: true,
    enforceCancellationNotice: true,
    preventPastBookings: true,
    enforceMaxDuration: true,
    maxBookingDurationHours: 8,
    fatigueRulesEnabled: true,
    fatigueLateFinishTime: '22:00',
    fatigueEarlyStartTime: '07:00',
    fatigueMinRestHours: 12,
    fatigueMaxDutyHoursPerDay: 11,
    fatigueMaxFlightHoursPerDay: 7,
    fatigueMaxLateFinishes7Days: 3,
    fatigueBreakRequiredAfterHours: 5,
    fatigueMinBreakMinutes: 30,
    fatigueIncludeSupervision: true,
    fatigueBlockOnBreach: true
  });

  useEffect(() => {
    if (settings) {
      setFormData({
        minBookingNoticeHours: settings.min_booking_notice_hours,
        maxBookingAdvanceDays: settings.max_booking_advance_days,
        maxActiveBookingsPerMember: settings.max_active_bookings_per_member ?? 0,
        maxRecurrenceOccurrences: settings.max_recurrence_occurrences ?? 12,
        allowDoubleBooking: settings.allow_double_booking,
        requireInstructorApproval: settings.require_instructor_approval,
        cancellationNoticeHours: settings.instructor_cancellation_notice_hours ?? settings.cancellation_notice_hours,
        privateCancellationNoticeHours: settings.private_cancellation_notice_hours ?? settings.cancellation_notice_hours,
        enforceMinNotice: settings.enforce_min_notice,
        enforceMaxAdvance: settings.enforce_max_advance,
        enforceCancellationNotice: settings.enforce_cancellation_notice,
        preventPastBookings: settings.prevent_past_bookings ?? true,
        enforceMaxDuration: settings.enforce_max_duration ?? true,
        maxBookingDurationHours: settings.max_booking_duration_hours ?? 8,
        fatigueRulesEnabled: settings.fatigue_rules_enabled ?? true,
        fatigueLateFinishTime: settings.fatigue_late_finish_time ?? '22:00',
        fatigueEarlyStartTime: settings.fatigue_early_start_time ?? '07:00',
        fatigueMinRestHours: settings.fatigue_min_rest_hours ?? 12,
        fatigueMaxDutyHoursPerDay: settings.fatigue_max_duty_hours_per_day ?? 11,
        fatigueMaxFlightHoursPerDay: settings.fatigue_max_flight_hours_per_day ?? 7,
        fatigueMaxLateFinishes7Days: settings.fatigue_max_late_finishes_7_days ?? 3,
        fatigueBreakRequiredAfterHours: settings.fatigue_break_required_after_hours ?? 5,
        fatigueMinBreakMinutes: settings.fatigue_min_break_minutes ?? 30,
        fatigueIncludeSupervision: settings.fatigue_include_supervision ?? true,
        fatigueBlockOnBreach: settings.fatigue_block_on_breach ?? true
      });
    }
  }, [settings]);

  useEffect(() => {
    (window as any).__bookingrulesSettingsSave = async () => {
      const normalisedFormData = {
        ...formData,
        // Keep the legacy database value compatible with the duty-span limit.
        // It is no longer a separate prospective-booking warning control.
        fatigueMaxFlightHoursPerDay: Math.min(
          formData.fatigueMaxFlightHoursPerDay,
          formData.fatigueMaxDutyHoursPerDay,
        ),
      };
      const validationError = getBookingRulesValidationError(normalisedFormData);
      if (validationError) throw new Error(validationError);
      if (!Number.isInteger(formData.maxRecurrenceOccurrences) || formData.maxRecurrenceOccurrences < 2 || formData.maxRecurrenceOccurrences > 52) throw new Error('Choose a recurrence limit between 2 and 52.');
      const saveBookingFields = (window as any).__bookingFieldsEmbeddedSave;
      if (typeof saveBookingFields !== 'function') {
        throw new Error('Booking form field settings are not ready. Refresh the page and try again.');
      }
      await saveBookingFields();
      await updateSettings({
        min_booking_notice_hours: formData.minBookingNoticeHours,
        max_booking_advance_days: formData.maxBookingAdvanceDays,
        max_active_bookings_per_member: formData.maxActiveBookingsPerMember,
        max_recurrence_occurrences: formData.maxRecurrenceOccurrences,
        allow_double_booking: formData.allowDoubleBooking,
        require_instructor_approval: formData.requireInstructorApproval,
        cancellation_notice_hours: formData.cancellationNoticeHours,
        instructor_cancellation_notice_hours: formData.cancellationNoticeHours,
        private_cancellation_notice_hours: formData.privateCancellationNoticeHours,
        enforce_min_notice: formData.enforceMinNotice,
        enforce_max_advance: formData.enforceMaxAdvance,
        enforce_cancellation_notice: formData.enforceCancellationNotice,
        prevent_past_bookings: formData.preventPastBookings,
        enforce_max_duration: formData.enforceMaxDuration,
        max_booking_duration_hours: formData.maxBookingDurationHours,
        fatigue_rules_enabled: formData.fatigueRulesEnabled,
        fatigue_late_finish_time: formData.fatigueLateFinishTime,
        fatigue_early_start_time: formData.fatigueEarlyStartTime,
        fatigue_min_rest_hours: formData.fatigueMinRestHours,
        fatigue_max_duty_hours_per_day: formData.fatigueMaxDutyHoursPerDay,
        fatigue_max_flight_hours_per_day: normalisedFormData.fatigueMaxFlightHoursPerDay,
        fatigue_max_late_finishes_7_days: formData.fatigueMaxLateFinishes7Days,
        fatigue_break_required_after_hours: formData.fatigueBreakRequiredAfterHours,
        fatigue_min_break_minutes: formData.fatigueMinBreakMinutes,
        fatigue_include_supervision: formData.fatigueIncludeSupervision,
        fatigue_block_on_breach: formData.fatigueBlockOnBreach
      });
    };
    (window as any).__bookingrulesSettingsCancel = () => {
      if (!settings) return;
      setFormData({
        minBookingNoticeHours: settings.min_booking_notice_hours,
        maxBookingAdvanceDays: settings.max_booking_advance_days,
        maxActiveBookingsPerMember: settings.max_active_bookings_per_member ?? 0,
        maxRecurrenceOccurrences: settings.max_recurrence_occurrences ?? 12,
        allowDoubleBooking: settings.allow_double_booking,
        requireInstructorApproval: settings.require_instructor_approval,
        cancellationNoticeHours: settings.instructor_cancellation_notice_hours ?? settings.cancellation_notice_hours,
        privateCancellationNoticeHours: settings.private_cancellation_notice_hours ?? settings.cancellation_notice_hours,
        enforceMinNotice: settings.enforce_min_notice,
        enforceMaxAdvance: settings.enforce_max_advance,
        enforceCancellationNotice: settings.enforce_cancellation_notice,
        preventPastBookings: settings.prevent_past_bookings ?? true,
        enforceMaxDuration: settings.enforce_max_duration ?? true,
        maxBookingDurationHours: settings.max_booking_duration_hours ?? 8,
        fatigueRulesEnabled: settings.fatigue_rules_enabled ?? true,
        fatigueLateFinishTime: settings.fatigue_late_finish_time ?? '22:00',
        fatigueEarlyStartTime: settings.fatigue_early_start_time ?? '07:00',
        fatigueMinRestHours: settings.fatigue_min_rest_hours ?? 12,
        fatigueMaxDutyHoursPerDay: settings.fatigue_max_duty_hours_per_day ?? 11,
        fatigueMaxFlightHoursPerDay: settings.fatigue_max_flight_hours_per_day ?? 7,
        fatigueMaxLateFinishes7Days: settings.fatigue_max_late_finishes_7_days ?? 3,
        fatigueBreakRequiredAfterHours: settings.fatigue_break_required_after_hours ?? 5,
        fatigueMinBreakMinutes: settings.fatigue_min_break_minutes ?? 30,
        fatigueIncludeSupervision: settings.fatigue_include_supervision ?? true,
        fatigueBlockOnBreach: settings.fatigue_block_on_breach ?? true
      });
      const cancelBookingFields = (window as any).__bookingFieldsEmbeddedCancel;
      if (typeof cancelBookingFields !== 'function') {
        throw new Error('Booking form field settings are not ready. Refresh the page and try again.');
      }
      cancelBookingFields();
    };
    return () => {
      delete (window as any).__bookingrulesSettingsSave;
      delete (window as any).__bookingrulesSettingsCancel;
    };
  }, [formData, settings, updateSettings]);

  const handleInputChange = (field: string, value: string | number | boolean) => {
    setFormData(prev => ({ ...prev, [field]: value }));
    onFormChange();
  };

  if (loading) {
    return (
      <div className="p-6 flex items-center justify-center">
        <div className="text-gray-500">Loading settings...</div>
      </div>
    );
  }
  if (error) return <SettingsLoadError section="Bookings & Rules" error={error} onRetry={refetch} />;

  return (
    <div className="p-6 space-y-8">
      <div>
        <h2 className="text-xl font-semibold text-gray-900 mb-2 flex items-center">
          <Clock className="h-5 w-5 mr-2" />
          Bookings & Rules
        </h2>
        <p className="text-gray-600">Configure booking constraints and validation rules</p>
      </div>

      <div className="space-y-6">
        <div>
          <h3 className="text-lg font-medium text-gray-900 mb-4">Booking Limits</h3>
          <div className="space-y-6">
            <div className="bg-gray-50 p-4 rounded-lg border border-gray-200">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center space-x-3">
                  <input
                    type="checkbox"
                    id="enforceMaxAdvance"
                    checked={formData.enforceMaxAdvance}
                    onChange={(e) => handleInputChange('enforceMaxAdvance', e.target.checked)}
                    disabled={!canEdit}
                    className="h-4 w-4 text-blue-600 focus:ring-blue-500 border-gray-300 rounded disabled:opacity-50"
                  />
                  <label htmlFor="enforceMaxAdvance" className="text-sm font-medium text-gray-700">
                    Enforce Maximum Advance Booking
                  </label>
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Max Advance Booking (days)</label>
                <input
                  type="number"
                  min="1"
                  max="365"
                  value={formData.maxBookingAdvanceDays}
                  onChange={(e) => handleInputChange('maxBookingAdvanceDays', parseInt(e.target.value))}
                  disabled={!canEdit || !formData.enforceMaxAdvance}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50"
                />
                <p className="text-xs text-gray-500 mt-1">How far in advance users can book</p>
              </div>
            </div>

            <div className="bg-gray-50 p-4 rounded-lg border border-gray-200">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center space-x-3">
                  <input
                    type="checkbox"
                    id="enforceMinNotice"
                    checked={formData.enforceMinNotice}
                    onChange={(e) => handleInputChange('enforceMinNotice', e.target.checked)}
                    disabled={!canEdit}
                    className="h-4 w-4 text-blue-600 focus:ring-blue-500 border-gray-300 rounded disabled:opacity-50"
                  />
                  <label htmlFor="enforceMinNotice" className="text-sm font-medium text-gray-700">
                    Enforce Minimum Booking Notice
                  </label>
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Minimum Booking Notice (hours)</label>
                <input
                  type="number"
                  min="0"
                  max="48"
                  value={formData.minBookingNoticeHours}
                  onChange={(e) => handleInputChange('minBookingNoticeHours', parseInt(e.target.value))}
                  disabled={!canEdit || !formData.enforceMinNotice}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50"
                />
                <p className="text-xs text-gray-500 mt-1">Applies only when an instructor is included in the booking.</p>
              </div>
            </div>

            <div className="bg-gray-50 p-4 rounded-lg border border-gray-200">
              <label htmlFor="max-recurrence-occurrences" className="block text-sm font-medium text-gray-700 mb-2">Maximum recurring occurrences</label>
              <input id="max-recurrence-occurrences" type="number" min="2" max="52" step="1" value={formData.maxRecurrenceOccurrences}
                onChange={event => handleInputChange('maxRecurrenceOccurrences', Number(event.target.value))} disabled={!canEdit}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500" />
              <p className="mt-1 text-xs text-gray-500">Default 12. Includes the first booking or Busy/Off duty period. Applies to count and end-date repeats; existing series are unchanged. Allowed range: 2–52.</p>
            </div>
            <div className="bg-gray-50 p-4 rounded-lg border border-gray-200">
              <label className="block text-sm font-medium text-gray-700 mb-2">Maximum active future bookings per member</label>
              <input
                type="number"
                min="0"
                max="100"
                value={formData.maxActiveBookingsPerMember}
                onChange={(e) => handleInputChange('maxActiveBookingsPerMember', Math.max(0, parseInt(e.target.value) || 0))}
                disabled={!canEdit}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50"
              />
              <p className="text-xs text-gray-500 mt-1">Counts confirmed and pending future bookings. Set to 0 for no limit.</p>
            </div>

            <div className="bg-gray-50 p-4 rounded-lg border border-gray-200">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center space-x-3">
                  <input
                    type="checkbox"
                    id="enforceCancellationNotice"
                    checked={formData.enforceCancellationNotice}
                    onChange={(e) => handleInputChange('enforceCancellationNotice', e.target.checked)}
                    disabled={!canEdit}
                    className="h-4 w-4 text-blue-600 focus:ring-blue-500 border-gray-300 rounded disabled:opacity-50"
                  />
                  <label htmlFor="enforceCancellationNotice" className="text-sm font-medium text-gray-700">
                    Enforce Cancellation Notice
                  </label>
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Instructor Flight Cancellation Notice (hours)</label>
                <input
                  type="number"
                  min="0"
                  max="72"
                  value={formData.cancellationNoticeHours}
                  onChange={(e) => handleInputChange('cancellationNoticeHours', parseInt(e.target.value))}
                  disabled={!canEdit || !formData.enforceCancellationNotice}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50"
                />
                <p className="text-xs text-gray-500 mt-1">Bookings with an instructor, including ground sessions.</p>
                <label className="block text-sm font-medium text-gray-700 mt-4 mb-2" htmlFor="private-cancellation-notice">Private Flight Cancellation Notice (hours)</label>
                <input
                  id="private-cancellation-notice"
                  type="number" min="0" max="72" step="1"
                  value={formData.privateCancellationNoticeHours}
                  onChange={(e) => handleInputChange('privateCancellationNoticeHours', Number(e.target.value))}
                  disabled={!canEdit || !formData.enforceCancellationNotice}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50"
                />
                <p className="text-xs text-gray-500 mt-1">Bookings without an instructor, including solo flights. This is based on the booking, not aircraft ownership.</p>
              </div>
            </div>

            <div className="bg-gray-50 p-4 rounded-lg border border-gray-200">
              <div className="flex items-center space-x-3 mb-3">
                <input
                  type="checkbox"
                  id="enforceMaxDuration"
                  checked={formData.enforceMaxDuration}
                  onChange={(e) => handleInputChange('enforceMaxDuration', e.target.checked)}
                  disabled={!canEdit}
                  className="h-4 w-4 text-blue-600 focus:ring-blue-500 border-gray-300 rounded disabled:opacity-50"
                />
                <label htmlFor="enforceMaxDuration" className="text-sm font-medium text-gray-700">
                  Enforce Maximum Booking Duration
                </label>
              </div>
              <label className="block text-sm font-medium text-gray-700 mb-2">Maximum Duration (hours)</label>
              <input
                type="number"
                min="1"
                max="24"
                value={formData.maxBookingDurationHours}
                onChange={(e) => handleInputChange('maxBookingDurationHours', parseInt(e.target.value))}
                disabled={!canEdit || !formData.enforceMaxDuration}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50"
              />
              <p className="text-xs text-gray-500 mt-1">Stops accidental all-day or overnight allocations</p>
            </div>
          </div>
        </div>

        <div>
          <h3 className="text-lg font-medium text-gray-900 mb-4">Booking Permissions</h3>
          <div className="space-y-4">
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
              <p className="text-sm font-medium text-amber-900">Past bookings are allowed</p>
              <p className="mt-1 text-sm text-amber-800">
                The booking form warns users when a start time is in the past, but still allows the booking to be created for backdating and admin corrections.
              </p>
            </div>

            <div className="bg-amber-50 p-4 rounded-lg border border-amber-200">
              <div className="flex items-start space-x-3">
                <input
                  type="checkbox"
                  id="requireInstructorApproval"
                  checked={formData.requireInstructorApproval}
                  onChange={(e) => handleInputChange('requireInstructorApproval', e.target.checked)}
                  disabled={!canEdit}
                  className="h-4 w-4 text-blue-600 focus:ring-blue-500 border-gray-300 rounded disabled:opacity-50 mt-0.5"
                />
                <div>
                  <label htmlFor="requireInstructorApproval" className="text-sm font-medium text-gray-700 block">
                    Require instructor approval for solo flights
                  </label>
                  <p className="text-xs text-gray-600 mt-1">
                    When enabled, solo flight bookings will be set to pending status and all admins and instructors will receive a notification to approve the booking.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-gray-200 p-4">
          <CancellationReasonsSettings canEdit={canEdit} />
        </div>

        <div>
          <h3 className="text-lg font-medium text-gray-900 mb-4">Fatigue Management</h3>
          <div className="space-y-4 rounded-lg border border-blue-200 bg-blue-50 p-4">
            <div className="flex items-start space-x-3">
              <input
                type="checkbox"
                id="fatigueRulesEnabled"
                checked={formData.fatigueRulesEnabled}
                onChange={(e) => handleInputChange('fatigueRulesEnabled', e.target.checked)}
                disabled={!canEdit}
                className="mt-0.5 h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 disabled:opacity-50"
              />
              <div>
                <label htmlFor="fatigueRulesEnabled" className="text-sm font-semibold text-gray-900">
                  Apply instructor fatigue checks to bookings
                </label>
                <p className="mt-1 text-xs text-blue-900">
                  Reference: CASA CAO 48.1 Plain English Guide, Appendix 6 flight training. These checks use CRM-known bookings and do not replace the operator's full fatigue management obligations or an instructor's fitness-for-duty assessment.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Late finish starts after</label>
                <input
                  type="time"
                  value={formData.fatigueLateFinishTime}
                  onChange={(e) => handleInputChange('fatigueLateFinishTime', e.target.value)}
                  disabled={!canEdit || !formData.fatigueRulesEnabled}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Early start before</label>
                <input
                  type="time"
                  value={formData.fatigueEarlyStartTime}
                  onChange={(e) => handleInputChange('fatigueEarlyStartTime', e.target.value)}
                  disabled={!canEdit || !formData.fatigueRulesEnabled}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Minimum rest between instructor duties (hours)</label>
                <input
                  type="number"
                  min="0"
                  max="24"
                  value={formData.fatigueMinRestHours}
                  onChange={(e) => handleInputChange('fatigueMinRestHours', parseFloat(e.target.value))}
                  disabled={!canEdit || !formData.fatigueRulesEnabled}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Maximum instructor duty span per day (hours)</label>
                <input
                  type="number"
                  min="1"
                  max="16"
                  step="0.5"
                  value={formData.fatigueMaxDutyHoursPerDay}
                  onChange={(e) => handleInputChange('fatigueMaxDutyHoursPerDay', parseFloat(e.target.value))}
                  disabled={!canEdit || !formData.fatigueRulesEnabled}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Maximum late finishes in 7 days</label>
                <input
                  type="number"
                  min="0"
                  max="7"
                  value={formData.fatigueMaxLateFinishes7Days}
                  onChange={(e) => handleInputChange('fatigueMaxLateFinishes7Days', parseInt(e.target.value))}
                  disabled={!canEdit || !formData.fatigueRulesEnabled}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Ask about a missing break after (hours)</label>
                <input
                  type="number"
                  min="1"
                  max="16"
                  step="0.5"
                  value={formData.fatigueBreakRequiredAfterHours}
                  onChange={(e) => handleInputChange('fatigueBreakRequiredAfterHours', parseFloat(e.target.value))}
                  disabled={!canEdit || !formData.fatigueRulesEnabled}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50"
                />
                <p className="mt-1 text-xs text-gray-500">Default 5 hours reflects Pilots Award clause 17.1.</p>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Minimum break that satisfies the check (minutes)</label>
                <input
                  type="number"
                  min="1"
                  max="240"
                  step="5"
                  value={formData.fatigueMinBreakMinutes}
                  onChange={(e) => handleInputChange('fatigueMinBreakMinutes', parseInt(e.target.value))}
                  disabled={!canEdit || !formData.fatigueRulesEnabled}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50"
                />
                <p className="mt-1 text-xs text-gray-500">Default 30 minutes. Confirm award coverage and any applicable exception.</p>
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">
                <span className="font-medium">Duty span model</span>
                <span className="mt-0.5 block text-xs text-blue-700">
                  The Duty Clock is authoritative. Without it, duty runs from 30 minutes before the first booking or supervision to 30 minutes after the last; activity inside that span is not added together.
                </span>
              </div>

              <label className="flex items-start gap-2 text-sm text-gray-700">
                <input
                  type="checkbox"
                  checked={formData.fatigueBlockOnBreach}
                  onChange={(e) => handleInputChange('fatigueBlockOnBreach', e.target.checked)}
                  disabled={!canEdit || !formData.fatigueRulesEnabled}
                  className="mt-0.5 h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 disabled:opacity-50"
                />
                <span>
                  Block bookings that breach fatigue rules
                  <span className="block text-xs text-gray-500">Turn off to warn only while you are testing the limits.</span>
                </span>
              </label>
            </div>

            <div className="rounded-lg border border-blue-200 bg-white/70 p-3 text-xs leading-5 text-blue-950">
              The booking validator checks the first-to-last daily duty span, 12 hours off-duty between CRM duties, 60 hours duty in 7 days, 100 hours duty in 14 days, recorded flight time over 28 and 365 days, a 36-hour off-duty gap in 7 days, and 6 off-duty days in 28 days. The separate missing-break prompt defaults to the Pilots Award clause 17.1 threshold. Confirm that award coverage and any exception apply to each engagement. The CRM can only assess activity recorded here.
            </div>
          </div>
        </div>

        <div className="pt-2 border-t border-gray-200">
          <BookingFieldSettings canEdit={canEdit} onFormChange={onFormChange} embedded />
        </div>
      </div>
    </div>
  );
};
