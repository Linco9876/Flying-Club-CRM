import { groundSessionTimes, toLocalDateTimeInputValue } from '../../utils/logDateTime';
import { useAuth } from '../../context/AuthContext';
import { hasRole } from '../../utils/rbac';
import { SearchableSelect } from '../common/SearchableSelect';
import { FinancialStatusRetry } from '../common/FinancialStatusRetry';
import { openOutstandingRecordPopup } from '../../utils/outstandingRecordPopup';
import { useBookingParticipantNames } from '../../hooks/useBookingParticipantNames';
import { useKeyboardDialog } from '../../hooks/useKeyboardDialog';
import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Loader2, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { useBillingSettings } from '../../hooks/useBillingSettings';
import { useGroundSessionDescriptions } from '../../hooks/useGroundSessionDescriptions';
import { useGroundSessionLogs } from '../../hooks/useGroundSessionLogs';
import { useUsers } from '../../hooks/useUsers';
import { Booking } from '../../types';
import {
  buildGroundSessionBillingDefaults,
  getAllowedGroundSessionPaymentTypes,
  getGroundSessionHourlyRate,
  groundSessionPilotAccount,
  isPrepaidPaymentTypeName,
  resolveGroundSessionPaymentMethod,
} from '../../utils/groundSessionBilling';
import { useFinancialProviders } from '../../context/financialProviderState';
import { shouldCaptureFinancialDetails } from '../../utils/financialProviderPresentation';
import { isPaymentMethodAvailable, isPaymentTypeAvailable } from '../../utils/paymentMethodAvailability';

interface GroundSessionLogModalProps {
  booking: Booking;
  onClose: () => void;
  onSuccess: () => void;
  mode?: 'create' | 'edit';
  groundSessionLogId?: string;
  isKioskMode?: boolean;
}

const roundUpToQuarterHour = (hours: number) => {
  if (!Number.isFinite(hours) || hours <= 0) return 0.25;
  return Math.max(0.25, Math.ceil((hours - Number.EPSILON) * 4) / 4);
};

const hoursBetween = (start: string | Date, end: string | Date) => {
  const startMs = new Date(start).getTime();
  const endMs = new Date(end).getTime();
  return Math.max(0, (endMs - startMs) / (1000 * 60 * 60));
};

export const GroundSessionLogModal: React.FC<GroundSessionLogModalProps> = ({
  booking,
  onClose,
  onSuccess,
  mode = 'create',
  groundSessionLogId,
  isKioskMode = false,
}) => {
  const keyboardDialog = useKeyboardDialog();
  const { user } = useAuth();
  const isAdmin = (user?.roles?.length ? user.roles : [user?.role]).includes('admin');
  const canAddLessonRecord = user?.id === booking.instructorId || hasRole(user, 'admin') || hasRole(user, 'cfi');
  const {
    flightTypes,
    paymentMethods,
    loading: billingSettingsLoading,
    error: billingSettingsError,
  } = useBillingSettings();
  const {
    options: descriptionOptions,
    loading: descriptionLoading,
    error: descriptionError,
  } = useGroundSessionDescriptions();
  const { logs, loading: logsLoading, createGroundSessionLog, updateGroundSessionLog } = useGroundSessionLogs(booking.id, { loadList: mode === 'edit' });
  const { users } = useUsers(!isKioskMode);
  const {
    capabilities: financialProviders,
    loading: financialProvidersLoading,
    error: financialProvidersError,
  } = useFinancialProviders();
  const financialCaptureEnabled = shouldCaptureFinancialDetails(financialProviders);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formData, setFormData] = useState(() => {
    const billingDefaults = buildGroundSessionBillingDefaults(booking);
    return {
      start_time: toLocalDateTimeInputValue(booking.startTime),
      duration_hours: String(roundUpToQuarterHour(hoursBetween(booking.startTime, booking.endTime))),
      flight_type_id: billingDefaults.paymentTypeId,
      payment_type: billingDefaults.paymentMethodName,
      description_option_id: '',
      description_text: '',
      notes: booking.notes || '',
    };
  });

  const activeDescriptions = descriptionOptions.filter(option => option.active);
  const providerPaymentMethods = paymentMethods.filter(method =>
    isPaymentMethodAvailable(method, financialProviders)
  );
  const pilotAccountMethod = groundSessionPilotAccount(providerPaymentMethods);
  const activePaymentMethods = providerPaymentMethods.filter(method =>
    method.id === pilotAccountMethod?.id || !isPrepaidPaymentTypeName(method.name)
  );
  const activeFlightTypes = flightTypes.filter(type => type.active &&
    (isPrepaidPaymentTypeName(type.name) || isPaymentTypeAvailable(type, activePaymentMethods, financialProviders))
  );
  const selectedFlightType = activeFlightTypes.find(type => type.id === formData.flight_type_id);
  const forcedPaymentMethod = selectedFlightType?.forcedPaymentMethodId
    ? activePaymentMethods.find(method => method.id === selectedFlightType.forcedPaymentMethodId)
    : null;
  const isPrepaidPaymentType = isPrepaidPaymentTypeName(selectedFlightType?.name);
  const isPaymentMethodLocked = isPrepaidPaymentType || Boolean(forcedPaymentMethod);
  const paymentMethodName = resolveGroundSessionPaymentMethod({
    paymentTypeName: selectedFlightType?.name,
    forcedPaymentMethodName: forcedPaymentMethod?.name,
    currentPaymentMethodName: formData.payment_type,
    pilotAccountPaymentMethodName: pilotAccountMethod?.name,
  });
  const prepaidUnavailable = !pilotAccountMethod;
  const blockedPrepaidSelection = financialCaptureEnabled && prepaidUnavailable && isPrepaidPaymentType;
  const prepaidUnavailableMessage = financialProviders.xero.accountingAvailable
    ? 'Pre-Paid is unavailable for this session. Pilot Account is turned off in Billing & Rates.'
    : 'Pre-Paid is unavailable for this session until Xero accounting is connected.';
  const selectedDescription = activeDescriptions.find(option => option.id === formData.description_option_id);
  const allowedPaymentTypes = getAllowedGroundSessionPaymentTypes(
    activeFlightTypes,
    selectedDescription?.pricingMode,
    selectedDescription?.rates,
  );
  const pricingFlightType = activeFlightTypes.find(type =>
    type.id === (formData.flight_type_id || selectedDescription?.flightTypeId)
  );
  const { pilotName, instructorName } = useBookingParticipantNames(booking, users, isKioskMode);
  const estimatedCost = useMemo(() => {
    if (selectedDescription?.pricingMode === 'fixed') {
      return Math.round((Number(selectedDescription.fixedRate || 0) + Number.EPSILON) * 100) / 100;
    }
    const hourlyRate = getGroundSessionHourlyRate(
      selectedDescription?.rates,
      pricingFlightType?.id,
    );
    return Math.round((hourlyRate * Number(formData.duration_hours || 0) + Number.EPSILON) * 100) / 100;
  }, [formData.duration_hours, pricingFlightType?.id, selectedDescription]);

  useEffect(() => {
    if (mode !== 'edit' || !groundSessionLogId || logsLoading) return;
    const existing = logs.find(log => log.id === groundSessionLogId);
    if (!existing) return;
    setFormData({
      start_time: toLocalDateTimeInputValue(existing.startTime),
      duration_hours: String(roundUpToQuarterHour(existing.durationHours)),
      flight_type_id: existing.flightTypeId || '',
      payment_type: existing.paymentType || '',
      description_option_id: existing.descriptionOptionId || '',
      description_text: existing.descriptionText || '',
      notes: existing.notes || '',
    });
  }, [groundSessionLogId, logs, logsLoading, mode]);

  const sessionTimes = groundSessionTimes(formData.start_time, Number(formData.duration_hours));

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isSubmitting) return;

    if (financialProvidersError) {
      toast.error(isAdmin ? 'Financial service status could not be confirmed. Try again before saving the ground session.' : 'Try again before saving the ground session.');
      return;
    }
    if (billingSettingsError || descriptionError) {
      toast.error(isAdmin ? 'Ground session billing settings could not be loaded. Try again before saving.' : 'Try again before saving the ground session.');
      return;
    }

    if (!booking.studentId) {
      toast.error('Ground session bookings need a member linked to them');
      return;
    }
    if (!booking.instructorId) {
      toast.error('Ground session bookings need an instructor assigned');
      return;
    }
    if (blockedPrepaidSelection) {
      toast.error(prepaidUnavailableMessage);
      return;
    }
    if (financialCaptureEnabled && formData.flight_type_id && !selectedFlightType) {
      toast.error('This payment type is unavailable. Choose an enabled payment type.');
      return;
    }
    if (financialCaptureEnabled && !paymentMethodName) {
      toast.error('Payment method is required');
      return;
    }
    if (financialCaptureEnabled && !activePaymentMethods.some(method => method.name === paymentMethodName)) {
      toast.error('This payment method is unavailable. Choose an enabled payment method.');
      return;
    }
    if (!formData.description_option_id) {
      toast.error('Description is required');
      return;
    }
    if (financialCaptureEnabled && selectedDescription?.pricingMode !== 'fixed' && !selectedDescription?.flightTypeId && !formData.flight_type_id) {
      toast.error('Payment Type is required for hourly ground-session charges');
      return;
    }
    if (
      financialCaptureEnabled
      && selectedDescription?.pricingMode === 'flight_type_hourly'
      && !allowedPaymentTypes.some(type => type.id === formData.flight_type_id)
    ) {
      toast.error('Select a Payment Type with a rate configured for this Ground Session Type');
      return;
    }
    if (!sessionTimes) {
      toast.error('Enter a valid session start and duration greater than zero');
      return;
    }

    setIsSubmitting(true);
    const payload = {
      booking_id: booking.id,
      student_id: booking.studentId,
      instructor_id: booking.instructorId,
      ...sessionTimes,
      ...(financialCaptureEnabled && {
        flight_type_id: formData.flight_type_id,
        payment_type: paymentMethodName,
      }),
      description_option_id: formData.description_option_id,
      description_text: selectedDescription?.name || formData.description_text || '',
      notes: formData.notes,
    };

    const result = mode === 'edit' && groundSessionLogId
      ? await updateGroundSessionLog(groundSessionLogId, payload)
      : await createGroundSessionLog(payload);

    setIsSubmitting(false);

    if (result.error) {
      toast.error(result.error);
      return;
    }

    toast.success(mode === 'edit' ? 'Ground session log updated' : 'Ground session logged');
    onSuccess();
    onClose();
    const savedLogId = ('data' in result ? result.data?.id : undefined) || groundSessionLogId;
    if (mode === 'create' && canAddLessonRecord && selectedDescription?.requiresTrainingRecord && savedLogId) {
      openOutstandingRecordPopup({ groundSessionLogId: savedLogId });
    }
  };

  const isLoading = logsLoading || descriptionLoading || financialProvidersLoading || billingSettingsLoading;

  return (
    <div {...keyboardDialog} className="keyboard-dialog-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="ground-session-log-title" className="keyboard-aware-dialog relative flex max-h-[calc(var(--portal-viewport-height)*0.9)] w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
        {(isLoading || isSubmitting) && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-white/85">
            <div className="flex flex-col items-center gap-3 rounded-xl border border-blue-100 bg-white px-5 py-4 shadow-lg">
              <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
              <p className="text-sm font-semibold text-gray-900">
                {isSubmitting ? 'Saving ground session...' : 'Loading ground session details...'}
              </p>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between border-b border-gray-200 bg-gray-50 px-5 py-4">
          <div>
            <h2 id="ground-session-log-title" className="text-lg font-semibold text-gray-900">
              {mode === 'edit' ? 'Edit Ground Session Log' : 'Log Ground Session'}
            </h2>
            <p className="text-sm text-gray-500">
              {instructorName ? `${pilotName} with ${instructorName}` : pilotName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Close ground session log"
            className="rounded-md p-2 text-gray-500 transition-colors hover:bg-gray-200 hover:text-gray-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto">
          <div className="space-y-5 p-5">
            {(financialProvidersError || billingSettingsError || descriptionError) && (
              <div className="flex gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                {financialProvidersError
                  ? <FinancialStatusRetry />
                  : isAdmin ? 'Ground session settings could not be loaded. Try again before saving.' : 'Your entries are still here. Try again before saving.'}
              </div>
            )}
            {isAdmin && !financialProvidersLoading && !financialProvidersError && !financialCaptureEnabled && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
                This ground session will be saved without payment details.
              </div>
            )}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <label className="space-y-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">Session Start</span>
                <input
                  type="datetime-local"
                  required
                  value={formData.start_time}
                  onChange={(event) => {
                    const value = event.target.value;
                    setFormData(current => ({ ...current, start_time: value }));
                  }}
                  className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                />
              </label>

              <label className="space-y-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">Duration (15 min blocks)</span>
                <input
                  type="number"
                  min="0.25"
                  step="0.25"
                  value={formData.duration_hours}
                  required
                  onChange={(event) => {
                    const value = event.target.value;
                    setFormData(current => ({ ...current, duration_hours: value }));
                  }}
                  onBlur={() => {
                    const value = Number(formData.duration_hours);
                    if (Number.isFinite(value) && value > 0) setFormData(current => ({ ...current, duration_hours: String(roundUpToQuarterHour(value)) }));
                  }}
                  className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                />
              </label>
            </div>

            <p className="text-xs text-gray-500">Times are shown in your local time. {sessionTimes ? `Session finishes ${toLocalDateTimeInputValue(sessionTimes.end_time).replace('T', ' ')}.` : 'Enter a complete start time and duration.'}</p>

            {financialCaptureEnabled && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <label className="space-y-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">Payment Type</span>
                <SearchableSelect
                  aria-label="Payment type"
                  value={formData.flight_type_id}
                  onChange={(event) => setFormData(current => ({ ...current, flight_type_id: event.target.value }))}
                  className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                >
                  <option value="">Select payment type</option>
                  {allowedPaymentTypes.map(type => (
                    <option key={type.id} value={type.id} disabled={prepaidUnavailable && isPrepaidPaymentTypeName(type.name)}>
                      {type.name}
                    </option>
                  ))}
                </SearchableSelect>
              </label>

              <label className="space-y-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">Payment Method</span>
                <SearchableSelect
                  aria-label="Payment method"
                  value={paymentMethodName}
                  onChange={(event) => setFormData(current => ({ ...current, payment_type: event.target.value }))}
                  disabled={isPaymentMethodLocked}
                  className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                >
                  <option value="">Select payment method</option>
                  {activePaymentMethods.map(method => (
                    <option key={method.id} value={method.name}>
                      {method.name}
                    </option>
                  ))}
                </SearchableSelect>
                {isPrepaidPaymentType && !prepaidUnavailable && (
                  <span className="block text-xs text-gray-500">
                    Prepaid sessions are charged to the Pilot Account.
                  </span>
                )}
              </label>
              {prepaidUnavailable && allowedPaymentTypes.some(type => isPrepaidPaymentTypeName(type.name)) && (
                <p className="text-xs text-amber-800 md:col-span-2 dark:text-amber-200">
                  {prepaidUnavailableMessage}
                </p>
              )}
            </div>
            )}

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <label className="space-y-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">Description</span>
                <SearchableSelect
                  aria-label="Description"
                  value={formData.description_option_id}
                  onChange={(event) => {
                    const option = activeDescriptions.find(item => item.id === event.target.value);
                    const allowedTypes = financialCaptureEnabled
                      ? getAllowedGroundSessionPaymentTypes(
                        activeFlightTypes,
                        option?.pricingMode,
                        option?.rates,
                      )
                      : [];
                    setFormData(current => ({
                      ...current,
                      description_option_id: event.target.value,
                      ...(financialCaptureEnabled && {
                        flight_type_id: allowedTypes.some(type => type.id === current.flight_type_id)
                          ? current.flight_type_id
                          : option?.flightTypeId && allowedTypes.some(type => type.id === option.flightTypeId)
                            ? option.flightTypeId
                            : '',
                      }),
                    }));
                  }}
                  className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                >
                  <option value="">Select description</option>
                  {activeDescriptions.map(option => (
                    <option key={option.id} value={option.id}>
                      {option.name}
                    </option>
                  ))}
                </SearchableSelect>
              </label>

              {financialCaptureEnabled && (
              <div className="rounded-lg border border-blue-100 bg-blue-50 px-4 py-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Estimated charge (incl. GST)</p>
                <p className="mt-1 text-2xl font-bold text-blue-950">${estimatedCost.toFixed(2)}</p>
                <p className="mt-1 text-xs text-blue-700">
                  {selectedDescription?.pricingMode === 'fixed'
                    ? `${selectedDescription.name} fixed price`
                    : pricingFlightType
                      ? `${pricingFlightType.name} at $${getGroundSessionHourlyRate(selectedDescription?.rates, pricingFlightType.id).toFixed(2)} per hour`
                      : 'Select a Payment Type to calculate the hourly charge'}
                </p>
              </div>
              )}
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">Notes</span>
              <textarea
                value={formData.notes}
                onChange={(event) => setFormData(current => ({ ...current, notes: event.target.value }))}
                rows={4}
                className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
                placeholder={financialCaptureEnabled
                  ? 'Anything else to include on the ground session record or invoice.'
                  : 'Anything else to include on the ground session record.'}
              />
            </label>
          </div>

          <div className="flex justify-end gap-2 border-t border-gray-200 bg-gray-50 px-5 py-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || isLoading || blockedPrepaidSelection || Boolean(financialProvidersError) || Boolean(billingSettingsError) || Boolean(descriptionError)}
              className="rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {mode === 'edit' ? 'Save Ground Session' : 'Log Ground Session'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
