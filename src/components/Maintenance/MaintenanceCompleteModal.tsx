import React, { useEffect, useState } from 'react';
import { X, Loader2 } from 'lucide-react';
import { MaintenanceMilestone } from '../../hooks/useMaintenanceMilestones';
import toast from 'react-hot-toast';
import {
  addCalendarMonths,
  formatLocalDateInput,
  maintenanceMeterLabel,
  parseLocalDate
} from '../../utils/maintenanceRules';

interface MaintenanceCompleteModalProps {
  milestone: MaintenanceMilestone;
  aircraftRegistration: string;
  mode: 'register' | 'correct';
  onClose: () => void;
  onComplete: (data: {
    completedDate: Date;
    completedTach: number;
    nextDueHours?: number;
    nextDueDate?: Date;
    notes?: string;
  }) => Promise<void>;
  onCorrect: (data: {
    nextDueHours?: number;
    nextDueDate?: Date;
  }) => Promise<void>;
}

export const MaintenanceCompleteModal: React.FC<MaintenanceCompleteModalProps> = ({
  milestone,
  aircraftRegistration,
  mode,
  onClose,
  onComplete,
  onCorrect
}) => {
  const [saving, setSaving] = useState(false);
  const today = formatLocalDateInput(new Date());
  const meterLabel = maintenanceMeterLabel(milestone.dueMeter);
  const currentHours = milestone.currentMeterHours;
  const previousHours = milestone.dueMeter === 'airswitch' ? milestone.lastCompletedAirswitch : milestone.lastCompletedTach;

  const [registerData, setRegisterData] = useState({
    completedDate: today,
    completedTach: currentHours ?? 0,
    nextDueHours: milestone.intervalHours > 0 ? (currentHours ?? 0) + milestone.intervalHours : 0,
    nextDueDate: milestone.intervalMonths > 0
      ? addCalendarMonths(today, milestone.intervalMonths)
      : '',
    notes: ''
  });

  useEffect(() => {
    setRegisterData(previous => ({
      ...previous,
      nextDueHours: milestone.intervalHours > 0
        ? previous.completedTach + milestone.intervalHours
        : 0,
      nextDueDate: milestone.intervalMonths > 0
        ? addCalendarMonths(previous.completedDate, milestone.intervalMonths)
        : ''
    }));
  }, [
    registerData.completedDate,
    registerData.completedTach,
    milestone.intervalHours,
    milestone.intervalMonths
  ]);

  const [correctData, setCorrectData] = useState({
    nextDueHours: milestone.nextDueHours ?? 0,
    nextDueDate: milestone.nextDueDate ? formatLocalDateInput(milestone.nextDueDate) : ''
  });

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (currentHours === undefined) {
      toast.error(`Log a ${meterLabel} reading before completing this check.`);
      return;
    }
    if (!Number.isFinite(registerData.completedTach) || registerData.completedTach < 0) {
      toast.error(`Enter valid ${meterLabel} hours for the completion.`);
      return;
    }
    if (registerData.completedTach > currentHours) {
      toast.error(`Completion reading cannot be above the aircraft's current ${currentHours.toFixed(1)} ${meterLabel} hours.`);
      return;
    }
    if (
      previousHours !== undefined &&
      registerData.completedTach < previousHours
    ) {
      toast.error('Completion reading cannot be below the previous maintenance reading.');
      return;
    }
    if (registerData.completedDate > today) {
      toast.error('Maintenance completion date cannot be in the future.');
      return;
    }
    if (
      milestone.lastCompletedDate &&
      parseLocalDate(registerData.completedDate) < milestone.lastCompletedDate
    ) {
      toast.error('Completion date cannot be earlier than the previous maintenance completion.');
      return;
    }
    if (
      !milestone.isOneTime &&
      (milestone.type === 'hours' || milestone.type === 'both') &&
      registerData.nextDueHours <= registerData.completedTach
    ) {
      toast.error('The next due reading must be greater than the completion reading.');
      return;
    }
    if (
      !milestone.isOneTime &&
      (milestone.type === 'calendar' || milestone.type === 'both') &&
      (!registerData.nextDueDate || registerData.nextDueDate <= registerData.completedDate)
    ) {
      toast.error('The next calendar deadline must be after the completion date.');
      return;
    }
    setSaving(true);
    try {
      await onComplete({
        completedDate: parseLocalDate(registerData.completedDate),
        completedTach: registerData.completedTach,
        nextDueHours: registerData.nextDueHours > 0 ? registerData.nextDueHours : undefined,
        nextDueDate: registerData.nextDueDate ? parseLocalDate(registerData.nextDueDate) : undefined,
        notes: registerData.notes || undefined
      });
      onClose();
    } catch (error) {
      console.error('Error completing maintenance:', error);
    } finally {
      setSaving(false);
    }
  };

  const handleCorrectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      (milestone.type === 'hours' || milestone.type === 'both') &&
      (!Number.isFinite(correctData.nextDueHours) || correctData.nextDueHours <= 0)
    ) {
      toast.error(`Enter a valid ${meterLabel} due reading.`);
      return;
    }
    if (
      (milestone.type === 'calendar' || milestone.type === 'both') &&
      !correctData.nextDueDate
    ) {
      toast.error('Enter a valid next due date.');
      return;
    }
    setSaving(true);
    try {
      await onCorrect({
        nextDueHours: correctData.nextDueHours > 0 ? correctData.nextDueHours : undefined,
        nextDueDate: correctData.nextDueDate ? parseLocalDate(correctData.nextDueDate) : undefined
      });
      onClose();
    } catch (error) {
      console.error('Error correcting maintenance:', error);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="maintenance-complete-title" className="bg-white rounded-lg shadow-xl max-w-2xl w-full max-h-[calc(var(--portal-viewport-height)*0.9)] overflow-y-auto">
        <div className="flex justify-between items-start p-6 border-b border-gray-200">
          <div>
            <h2 id="maintenance-complete-title" className="text-xl font-semibold text-gray-900">
              {mode === 'register' ? 'Register Maintenance' : 'Correct Deadline'}
            </h2>
            <p className="text-sm text-gray-600 mt-1">{aircraftRegistration} - {milestone.title}</p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close maintenance update"
            className="p-2 hover:bg-gray-100 rounded-lg transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {mode === 'register' && (
          <form onSubmit={handleRegisterSubmit}>
            {currentHours === undefined && (
              <p className="px-6 pt-4 text-sm text-amber-700">Log a {meterLabel} reading before completing this check.</p>
            )}
            <div className="p-6 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Date Completed <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="date"
                    value={registerData.completedDate}
                    onChange={(e) => setRegisterData(prev => ({ ...prev, completedDate: e.target.value }))}
                    max={today}
                    required
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    {meterLabel} Hours When Completed <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min={previousHours ?? 0}
                    max={currentHours}
                    value={registerData.completedTach}
                    onChange={(e) => setRegisterData(prev => ({ ...prev, completedTach: Number(e.target.value) }))}
                    required
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              {!milestone.isOneTime && (
              <div className="bg-blue-50 border border-blue-200 p-4 rounded-lg">
                <h4 className="text-sm font-semibold text-blue-900 mb-3">Next Deadline</h4>

                {(milestone.type === 'hours' || milestone.type === 'both') && (
                  <div className="mb-3">
                    <label className="block text-sm font-medium text-blue-900 mb-2">
                      Next Due {meterLabel} Hours
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min={registerData.completedTach + 0.1}
                      value={registerData.nextDueHours}
                      onChange={(e) => setRegisterData(prev => ({ ...prev, nextDueHours: Number(e.target.value) }))}
                      className="w-full px-3 py-2 border border-blue-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                    />
                    <p className="text-xs text-blue-700 mt-1">
                      Calculated: {registerData.completedTach} + {milestone.intervalHours} = {registerData.completedTach + milestone.intervalHours}
                    </p>
                  </div>
                )}

                {(milestone.type === 'calendar' || milestone.type === 'both') && (
                  <div>
                    <label className="block text-sm font-medium text-blue-900 mb-2">
                      Next Due Date
                    </label>
                    <input
                      type="date"
                      min={registerData.completedDate}
                      value={registerData.nextDueDate}
                      onChange={(e) => setRegisterData(prev => ({ ...prev, nextDueDate: e.target.value }))}
                      className="w-full px-3 py-2 border border-blue-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                    />
                    <p className="text-xs text-blue-700 mt-1">
                      Based on {milestone.intervalMonths} month{milestone.intervalMonths !== 1 ? 's' : ''} from completion date
                    </p>
                  </div>
                )}
              </div>
              )}

              {milestone.isOneTime && (
                <div className="bg-blue-50 border border-blue-200 p-4 rounded-lg">
                  <p className="text-sm text-blue-900">
                    This is a one-time milestone. Completing it will close the task without creating another deadline.
                  </p>
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Notes (optional)
                </label>
                <textarea
                  value={registerData.notes}
                  onChange={(e) => setRegisterData(prev => ({ ...prev, notes: e.target.value }))}
                  rows={3}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  placeholder="Add any additional notes about this maintenance..."
                />
              </div>
            </div>

            <div className="flex justify-end space-x-3 p-6 border-t border-gray-200">
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2 text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors"
                disabled={saving}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="flex items-center space-x-2 px-5 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-70"
                disabled={saving || currentHours === undefined}
              >
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>Complete Maintenance</span>
              </button>
            </div>
          </form>
        )}

        {mode === 'correct' && (
          <form onSubmit={handleCorrectSubmit}>
            <div className="p-6 space-y-4">
              <div className="bg-yellow-50 border border-yellow-200 p-4 rounded-lg mb-4">
                <p className="text-sm text-yellow-800">
                  You are correcting the deadline values. This will NOT create a maintenance log entry
                  or update the last completed date.
                </p>
              </div>

              {(milestone.type === 'hours' || milestone.type === 'both') && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Next Due {meterLabel} Hours
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    value={milestone.schedulingPending && correctData.nextDueHours === 0 ? '' : correctData.nextDueHours}
                    onChange={(e) => setCorrectData(prev => ({ ...prev, nextDueHours: Number(e.target.value) }))}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              )}

              {(milestone.type === 'calendar' || milestone.type === 'both') && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Next Due Date
                  </label>
                  <input
                    type="date"
                    value={correctData.nextDueDate}
                    onChange={(e) => setCorrectData(prev => ({ ...prev, nextDueDate: e.target.value }))}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              )}
            </div>

            <div className="flex justify-end space-x-3 p-6 border-t border-gray-200">
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2 text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors"
                disabled={saving}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="flex items-center space-x-2 px-5 py-2 bg-yellow-600 text-white rounded-lg hover:bg-yellow-700 transition-colors disabled:opacity-70"
                disabled={saving}
              >
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>Update Deadline</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
