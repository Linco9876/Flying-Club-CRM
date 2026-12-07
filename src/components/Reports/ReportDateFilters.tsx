import { useId } from 'react';
import { reportDateRanges, type ReportDateSelection } from '../../utils/reportDateRanges';

interface ReportDateFilterProps {
  range: ReportDateSelection;
  onChange: (range: ReportDateSelection) => void;
}

export function ReportQuickDates({ range, onChange }: ReportDateFilterProps) {
  return (
    <fieldset className="mb-4">
      <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-600">Quick date ranges</legend>
      <div className="flex flex-wrap gap-2">
        {reportDateRanges().map(preset => {
          const selected = range.label === preset.label && range.start === preset.start && range.end === preset.end;
          return (
            <button
              key={preset.label}
              type="button"
              aria-pressed={selected}
              onClick={() => onChange(preset)}
              className={`min-h-10 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${selected
                ? 'border-blue-600 bg-blue-600 text-white'
                : 'border-gray-300 bg-white text-gray-700 hover:border-blue-300 hover:bg-blue-50'}`}
            >
              {preset.label}
            </button>
          );
        })}
        {(range.start || range.end) && (
          <button type="button" onClick={() => onChange({ label: '', start: '', end: '' })} className="min-h-10 rounded-lg px-3 py-1.5 text-sm font-medium text-blue-700 hover:bg-blue-50">
            Clear dates
          </button>
        )}
      </div>
    </fieldset>
  );
}

export function ReportDateInputs({ range, onChange }: ReportDateFilterProps) {
  const id = useId();

  return ([['start', 'From Date'], ['end', 'To Date']] as const).map(([field, label]) => (
    <div key={field}>
      <label htmlFor={`${id}-${field}`} className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">{label}</label>
      <input
        id={`${id}-${field}`}
        type="date"
        value={range[field]}
        onChange={event => onChange({ ...range, label: '', [field]: event.target.value })}
        className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
      />
    </div>
  ));
}
