import type {
  BookingCancellationReason,
  BookingCancellationReasonInput,
} from '../hooks/useBookingCancellationReasons';

export const getCancellationReasonValidationError = (
  input: BookingCancellationReasonInput,
  existingReasons: BookingCancellationReason[],
  editingId?: string | null,
) => {
  const name = input.name.trim();
  if (!name) return 'Enter a cancellation reason name.';
  if (name.length > 100) return 'Cancellation reason names must be 100 characters or fewer.';
  if ((input.description?.trim().length || 0) > 500) return 'Cancellation reason descriptions must be 500 characters or fewer.';
  if (existingReasons.some(reason => reason.id !== editingId && reason.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase())) {
    return 'A cancellation reason with this name already exists.';
  }
  if (input.feeType !== 'none' && input.feeCalculation === 'fixed' && (!Number.isFinite(input.feeAmount) || input.feeAmount < 0)) {
    return 'Enter a valid fee amount of zero or more.';
  }
  if (!['fixed', 'percentage'].includes(input.feeCalculation)) return 'Choose a fee calculation method.';
  if (input.feeType !== 'none' && input.feeCalculation === 'percentage' && (!Number.isFinite(input.feePercentage) || input.feePercentage < 0 || input.feePercentage > 100)) return 'Enter a percentage between 0 and 100.';
  if (!Number.isInteger(input.displayOrder) || input.displayOrder < 0) {
    return 'Cancellation reason order must be a whole number of zero or more.';
  }
  return null;
};
