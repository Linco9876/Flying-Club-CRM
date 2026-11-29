export class AircraftTrackingValidationError extends Error {}
type Option = { trackingOptionId: string; name: string; status: string };
type Category = { trackingCategoryId: string; name: string; status: string; options: Option[] };
export function findExistingAircraftTracking(categories: Category[], request: {categoryId?: string; categoryName?: string; optionName?: string}) {
  const categoryId = String(request.categoryId || '').trim();
  const categoryName = String(request.categoryName || '').trim().toLowerCase();
  const optionName = String(request.optionName || '').trim().toLowerCase();
  const category = categories.find(c => categoryId ? c.trackingCategoryId === categoryId : c.name.trim().toLowerCase() === categoryName);
  if (!category || category.status.toUpperCase() !== 'ACTIVE') throw new AircraftTrackingValidationError('Select an existing active Xero tracking category. Refresh Xero to check the current options.');
  const option = category.options.find(o => o.name.trim().toLowerCase() === optionName);
  if (!option || option.status.toUpperCase() !== 'ACTIVE') throw new AircraftTrackingValidationError('No active Xero tracking option matches this aircraft. Choose an existing option, or save the aircraft without a tracking link and configure it later.');
  return {category, option, categoryCreated:false, optionCreated:false};
}
