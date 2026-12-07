import { isPrivateAircraft } from '../../utils/privateAircraft';
import { SearchableSelect } from '../common/SearchableSelect';
import React, { useState, useMemo } from 'react';
import { Download, Search, ChevronUp, ChevronDown, ChevronsUpDown, Loader, CheckCircle, AlertTriangle } from 'lucide-react';
import { useReportsData } from '../../hooks/useReportsData';
import { aircraftDateRanges, calculateAircraftStatistics, type AircraftStats } from '../../utils/aircraftStatistics';
import { logbookCsvCell } from '../../utils/flightLogPerson';

type SortField = keyof Omit<AircraftStats, 'id' | 'makeModel' | 'status'>;

export const AircraftStatisticsTab: React.FC = () => {
  const { flightLogs, bookings, users, aircraft, loading, error } = useReportsData();
  const datePresets = aircraftDateRanges();
  const [thisMonth] = datePresets;

  const [searchTerm, setSearchTerm] = useState('');
  const [dateRange, setDateRange] = useState(() => thisMonth);
  const [instructorFilter, setInstructorFilter] = useState('');
  const [pilotFilter, setPilotFilter] = useState('');
  const [sortField, setSortField] = useState<SortField>('registration');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const instructors = useMemo(() => users.filter(u => u.roles.includes('instructor') || u.roles.includes('senior_instructor')), [users]);
  const pilots = useMemo(() => users.filter(u => u.roles.includes('student') || u.roles.includes('pilot')), [users]);

  const stats = useMemo(
    () => calculateAircraftStatistics(aircraft, bookings, flightLogs, dateRange, instructorFilter, pilotFilter),
    [aircraft, bookings, flightLogs, dateRange, instructorFilter, pilotFilter]
  );

  const filtered = useMemo(() =>
    stats.filter(s => s.registration.toLowerCase().includes(searchTerm.toLowerCase()) ||
      s.makeModel.toLowerCase().includes(searchTerm.toLowerCase())),
    [stats, searchTerm]
  );

  const sorted = useMemo(() => {
    return [...filtered].sort((a, b) => {
      const av = a[sortField];
      const bv = b[sortField];
      const cmp = typeof av === 'string' ? av.localeCompare(bv as string) : (av as number) - (bv as number);
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [filtered, sortField, sortDir]);

  const handleSort = (field: SortField) => {
    if (sortField === field) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    else { setSortField(field); setSortDir('asc'); }
  };

  const exportCsv = () => {
    const headers = ['Registration', 'Make/Model', 'Status', 'Total Bookings', 'Completed', 'Total Hours', 'Dual Hours', 'Solo Hours', 'Landings', 'Takeoffs'];
    const rows = sorted.map(s => [
      s.registration, s.makeModel, s.status === 'private' ? 'Private aircraft' : s.status, s.totalBookings, s.completedFlights,
      s.totalHours.toFixed(1), s.dualHours.toFixed(1), s.soloHours.toFixed(1),
      s.totalLandings, s.totalTakeoffs
    ]);
    const csv = [headers, ...rows].map(r => r.map(logbookCsvCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'aircraft-statistics.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const SortIcon = ({ field }: { field: SortField }) => {
    if (sortField !== field) return <ChevronsUpDown className="h-3.5 w-3.5 text-gray-400 inline ml-1" />;
    return sortDir === 'asc'
      ? <ChevronUp className="h-3.5 w-3.5 text-blue-500 inline ml-1" />
      : <ChevronDown className="h-3.5 w-3.5 text-blue-500 inline ml-1" />;
  };

  const Th = ({ field, label }: { field: SortField; label: string }) => (
    <th
      className="px-5 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100 select-none whitespace-nowrap"
      onClick={() => handleSort(field)}
    >
      {label}<SortIcon field={field} />
    </th>
  );

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader className="h-6 w-6 animate-spin text-blue-500 mr-2" />
        <span className="text-gray-500">Loading aircraft statistics...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-red-700">
        Failed to load data: {error}
      </div>
    );
  }

  const totalFlightHours = sorted.reduce((s, a) => s + a.totalHours, 0);
  const serviceableCount = aircraft.filter(a => !isPrivateAircraft(a.id) && a.status === 'serviceable').length;

  return (
    <div className="space-y-5">
      {/* Filters */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-5">
        <fieldset className="mb-4">
          <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-600">Quick date ranges</legend>
          <div className="flex flex-wrap gap-2">
            {datePresets.map(({ label, start, end }) => {
              const selected = dateRange.label === label && dateRange.start === start && dateRange.end === end;
              return (
                <button
                  key={label}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setDateRange({ label, start, end })}
                  className={`min-h-10 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${selected
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-gray-300 bg-white text-gray-700 hover:border-blue-300 hover:bg-blue-50'}`}
                >
                  {label}
                </button>
              );
            })}
            {(dateRange.start || dateRange.end) && (
              <button type="button" onClick={() => setDateRange({ label: '', start: '', end: '' })} className="min-h-10 rounded-lg px-3 py-1.5 text-sm font-medium text-blue-700 hover:bg-blue-50">
                Clear dates
              </button>
            )}
          </div>
        </fieldset>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">Search Aircraft</label>
            <div className="relative">
              <Search className="h-4 w-4 absolute left-3 top-2.5 text-gray-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                placeholder="Registration or make..."
              />
            </div>
          </div>

          <div>
            <label htmlFor="aircraft-statistics-from" className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">From Date</label>
            <input
              id="aircraft-statistics-from"
              type="date"
              value={dateRange.start}
              onChange={e => setDateRange(p => ({ ...p, label: '', start: e.target.value }))}
              className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label htmlFor="aircraft-statistics-to" className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">To Date</label>
            <input
              id="aircraft-statistics-to"
              type="date"
              value={dateRange.end}
              onChange={e => setDateRange(p => ({ ...p, label: '', end: e.target.value }))}
              className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">Instructor</label>
            <SearchableSelect
              value={instructorFilter}
              onChange={e => setInstructorFilter(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">All Instructors</option>
              {instructors.map(i => (
                <option key={i.id} value={i.id}>{i.name}</option>
              ))}
            </SearchableSelect>
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">Pilot</label>
            <SearchableSelect
              value={pilotFilter}
              onChange={e => setPilotFilter(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">All Pilots</option>
              {pilots.map(p => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </SearchableSelect>
          </div>
        </div>

        <div className="flex justify-between items-center mt-4 pt-4 border-t border-gray-100">
          <p className="text-sm text-gray-500">
            Showing <span className="font-semibold text-gray-800">{sorted.length}</span> aircraft
          </p>
          <button
            onClick={exportCsv}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 text-white text-sm rounded-lg hover:bg-emerald-700 transition-colors"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {[
          { label: 'Club Aircraft', value: aircraft.filter(item => !isPrivateAircraft(item.id)).length, color: 'bg-blue-50 text-blue-700 border-blue-100' },
          { label: 'Club Aircraft Serviceable', value: serviceableCount, color: 'bg-green-50 text-green-700 border-green-100' },
          { label: 'Flight Hours (filtered)', value: totalFlightHours.toFixed(1), color: 'bg-sky-50 text-sky-700 border-sky-100' },
          { label: 'Total Bookings', value: sorted.reduce((s, a) => s + a.totalBookings, 0), color: 'bg-amber-50 text-amber-700 border-amber-100' },
        ].map(card => (
          <div key={card.label} className={`rounded-xl border p-4 ${card.color}`}>
            <p className="text-xs font-semibold uppercase tracking-wide opacity-70">{card.label}</p>
            <p className="text-2xl font-bold mt-1">{card.value}</p>
          </div>
        ))}
      </div>

      {/* Table */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="space-y-3 p-4 md:hidden">
          {sorted.map(s => (
            <article key={s.id} className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="truncate text-base font-semibold text-gray-900">{s.registration}</h3>
                  {s.makeModel && <p className="truncate text-xs text-gray-500">{s.makeModel}</p>}
                </div>
                {s.status === 'private' ? (
                  <span className="inline-flex shrink-0 rounded-full bg-slate-100 px-2 py-1 text-xs font-medium text-slate-700">Private</span>
                ) : s.status === 'serviceable' ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-green-100 px-2 py-1 text-xs font-medium text-green-700">
                    <CheckCircle className="h-3 w-3" />
                    Serviceable
                  </span>
                ) : (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-red-100 px-2 py-1 text-xs font-medium text-red-700">
                    <AlertTriangle className="h-3 w-3" />
                    {s.status}
                  </span>
                )}
              </div>
              <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg bg-blue-50 p-2">
                  <p className="text-xs text-blue-700">Bookings</p>
                  <p className="font-bold text-blue-900">{s.totalBookings}</p>
                </div>
                <div className="rounded-lg bg-green-50 p-2">
                  <p className="text-xs text-green-700">Hours</p>
                  <p className="font-bold text-green-900">{s.totalHours.toFixed(1)}</p>
                </div>
                <div className="rounded-lg bg-amber-50 p-2">
                  <p className="text-xs text-amber-700">Landings</p>
                  <p className="font-bold text-amber-900">{s.totalLandings}</p>
                </div>
              </div>
              <div className="mt-3 flex items-center justify-between text-sm text-gray-600">
                <span>{s.completedFlights} completed</span>
                <span>{s.totalTakeoffs} takeoffs</span>
              </div>
            </article>
          ))}
        </div>
        <div className="hidden overflow-x-auto md:block">
          <table className="min-w-full divide-y divide-gray-100">
            <thead className="bg-gray-50">
              <tr>
                <Th field="registration" label="Aircraft" />
                <th className="px-5 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider whitespace-nowrap">Status</th>
                <Th field="totalBookings" label="Bookings" />
                <Th field="completedFlights" label="Completed" />
                <Th field="totalHours" label="Total Hours" />
                <Th field="dualHours" label="Dual Hours" />
                <Th field="soloHours" label="Solo Hours" />
                <Th field="totalLandings" label="Landings" />
                <Th field="totalTakeoffs" label="Takeoffs" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {sorted.map(s => (
                <tr key={s.id} className="hover:bg-gray-50 transition-colors">
                  <td className="px-5 py-3.5 whitespace-nowrap">
                    <div className="text-sm font-semibold text-gray-900">{s.registration}</div>
                    {s.makeModel && <div className="text-xs text-gray-400">{s.makeModel}</div>}
                  </td>
                  <td className="px-5 py-3.5 whitespace-nowrap">
                    {s.status === 'private' ? (
                      <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">Private</span>
                    ) : s.status === 'serviceable' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-700">
                        <CheckCircle className="h-3 w-3" />
                        Serviceable
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-700">
                        <AlertTriangle className="h-3 w-3" />
                        {s.status}
                      </span>
                    )}
                  </td>
                  <td className="px-5 py-3.5 whitespace-nowrap text-sm text-gray-700">{s.totalBookings}</td>
                  <td className="px-5 py-3.5 whitespace-nowrap text-sm text-gray-700">{s.completedFlights}</td>
                  <td className="px-5 py-3.5 whitespace-nowrap text-sm font-semibold text-gray-900">{s.totalHours.toFixed(1)}</td>
                  <td className="px-5 py-3.5 whitespace-nowrap text-sm text-gray-700">{s.dualHours.toFixed(1)}</td>
                  <td className="px-5 py-3.5 whitespace-nowrap text-sm text-gray-700">{s.soloHours.toFixed(1)}</td>
                  <td className="px-5 py-3.5 whitespace-nowrap text-sm text-gray-700">{s.totalLandings}</td>
                  <td className="px-5 py-3.5 whitespace-nowrap text-sm text-gray-700">{s.totalTakeoffs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {sorted.length === 0 && (
          <div className="text-center py-16">
            <p className="text-gray-400 text-sm">No aircraft data found for the selected filters.</p>
          </div>
        )}
      </div>
    </div>
  );
};
