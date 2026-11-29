import React from 'react';
import { SearchableSelect } from '../common/SearchableSelect';

export function PilotFileCourseHeader({ courses, selectedId, onSelect, dualMinutes, soloMinutes }: {
  courses: { id: string; title: string }[];
  selectedId: string;
  onSelect: (id: string) => void;
  dualMinutes: number;
  soloMinutes: number;
}) {
  return (
    <div className="flex flex-col gap-4 border-b border-gray-200 p-4 sm:flex-row sm:items-end sm:justify-between dark:border-gray-700">
      <div className="w-full sm:max-w-xs">
        <h2 className="mb-3 text-lg font-semibold text-gray-900 dark:text-white">Training records</h2>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-gray-500 dark:text-gray-400">Course</span>
          <SearchableSelect aria-label="Course" value={selectedId} onChange={event => onSelect(event.target.value)} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-600 dark:bg-gray-900 dark:text-white">
            {courses.length ? courses.map(course => <option key={course.id} value={course.id}>{course.title}</option>) : <option value="">No courses available</option>}
          </SearchableSelect>
        </label>
      </div>
      <div>
        <p className="mb-2 text-xs text-gray-500 dark:text-gray-400">Course flight hours · all recorded flights</p>
        <dl className="grid grid-cols-3 gap-2 sm:gap-3">
          {[['Dual', dualMinutes], ['Solo', soloMinutes], ['Total', dualMinutes + soloMinutes]].map(([label, minutes]) => (
            <div key={label} className="rounded-xl bg-slate-50 p-3 dark:bg-slate-950/50">
              <dt className="text-xs font-medium text-gray-500 dark:text-gray-400">{label}</dt>
              <dd className={`mt-0.5 text-2xl font-semibold tabular-nums ${label === 'Total' ? 'text-blue-700 dark:text-blue-300' : 'text-gray-900 dark:text-white'}`}>{(Number(minutes) / 60).toFixed(1)}<span className="ml-1 text-xs font-normal text-gray-500">h</span></dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
