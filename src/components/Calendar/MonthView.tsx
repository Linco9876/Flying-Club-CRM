import { SearchableSelect } from '../common/SearchableSelect';
import React, { useState } from 'react';
import { format, startOfMonth, endOfMonth, eachDayOfInterval, isSameMonth, isToday, startOfWeek, endOfWeek, addDays } from 'date-fns';
import { Booking } from '../../types';
import { Plane, User } from 'lucide-react';
import { calendarAvailability, calendarDayWindow, clipCalendarPeriod } from '../../utils/calendarDayWindow';
import type { AircraftDowntime } from '../../lib/aircraftDowntime';

type MonthResourceType = 'aircraft' | 'instructor';

interface MonthViewProps {
  currentDate: Date;
  bookings: Booking[];
  aircraft: Array<{ id: string; registration: string; make: string; model: string }>;
  instructors: Array<{ id: string; name: string }>;
  defaultAircraftId?: string;
  resourcePreference?: {
    type: MonthResourceType;
    id: string;
    onChange: (type: MonthResourceType, id: string) => void;
  };
  aircraftDowntime?: AircraftDowntime[];
  onDayClick: (date: Date) => void;
  weekStartsOn: 0 | 1;
  showWeekends: boolean;
  startHour: number;
  endHour: number;
  passesBookingFilters: (booking: Booking) => boolean;
  getUnavailablePeriods: (resource: { id: string; type: MonthResourceType }, date: Date) => { startTime: Date; endTime: Date }[];
  getBookingColorClasses: (booking: Booking) => string;
  renderBookingSummary?: (booking: Booking, resourceType: MonthResourceType) => React.ReactNode;
}

export const MonthView: React.FC<MonthViewProps> = ({
  currentDate,
  bookings,
  aircraft,
  instructors,
  defaultAircraftId,
  resourcePreference,
  aircraftDowntime = [],
  onDayClick,
  weekStartsOn,
  showWeekends,
  startHour,
  endHour,
  passesBookingFilters,
  getUnavailablePeriods,
  getBookingColorClasses,
  renderBookingSummary,
}) => {
  const [localResource, setLocalResource] = useState<{ type: MonthResourceType; id: string }>({ type: 'aircraft', id: '' });
  const { type: selectedResourceType, id: selectedResourceId } = resourcePreference ?? localResource;
  const onResourceChange = resourcePreference?.onChange;
  const changeResource = React.useCallback((type: MonthResourceType, id: string) => {
    if (onResourceChange) onResourceChange(type, id);
    else setLocalResource({ type, id });
  }, [onResourceChange]);

  React.useEffect(() => {
    const resources = selectedResourceType === 'aircraft' ? aircraft : instructors;
    if (!resources.length || resources.some(resource => resource.id === selectedResourceId)) return;

    const preferred = selectedResourceType === 'aircraft' ? aircraft.find(a => a.id === defaultAircraftId) : undefined;
    changeResource(selectedResourceType, preferred?.id || resources[0].id);
  }, [aircraft, changeResource, defaultAircraftId, instructors, selectedResourceId, selectedResourceType]);

  const monthStart = startOfMonth(currentDate);
  const monthEnd = endOfMonth(currentDate);
  const calendarStart = startOfWeek(monthStart, { weekStartsOn });
  const calendarEnd = endOfWeek(monthEnd, { weekStartsOn });

  const calendarDays = eachDayOfInterval({ start: calendarStart, end: calendarEnd })
    .filter(day => showWeekends || (day.getDay() !== 0 && day.getDay() !== 6));

  const resourceBookings = bookings
    .filter(booking => selectedResourceType === 'aircraft' ? booking.aircraftId === selectedResourceId : booking.instructorId === selectedResourceId)
    .map(booking => ({ booking, startTime: new Date(booking.startTime), endTime: new Date(booking.endTime) }))
    .sort((left, right) => left.startTime.getTime() - right.startTime.getTime());

  const getStatusColor = (status: 'available' | 'limited' | 'unavailable'): string => {
    switch (status) {
      case 'available':
        return 'bg-white hover:bg-gray-50';
      case 'limited':
        return 'bg-yellow-50 hover:bg-yellow-100';
      case 'unavailable':
        return 'bg-gray-200 hover:bg-gray-300';
    }
  };

  const weekDays = weekStartsOn === 0
    ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
    : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const visibleWeekDays = showWeekends ? weekDays : weekDays.filter(day => day !== 'Sat' && day !== 'Sun');
  const columnCount = showWeekends ? 7 : 5;

  return (
    <div className="calendar-month-view p-3 sm:p-6">
      <div className="mb-4 rounded-lg border border-gray-200 bg-white p-3 sm:mb-6 sm:p-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">Resource Type</label>
            <SearchableSelect
              aria-label="Resource type"
              value={selectedResourceType}
              onChange={(e) => changeResource(e.target.value as MonthResourceType, '')}
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="aircraft">Aircraft</option>
              <option value="instructor">Instructor</option>
            </SearchableSelect>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              {selectedResourceType === 'aircraft' ? 'Select Aircraft' : 'Select Instructor'}
            </label>
            <SearchableSelect
              aria-label={selectedResourceType === 'aircraft' ? 'Select aircraft' : 'Select instructor'}
              value={selectedResourceId}
              onChange={(e) => changeResource(selectedResourceType, e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="" disabled>Select {selectedResourceType === 'aircraft' ? 'an aircraft' : 'an instructor'}</option>
              {selectedResourceType === 'aircraft'
                ? aircraft.map(a => (
                    <option key={a.id} value={a.id}>
                      {a.registration} - {a.make} {a.model}
                    </option>
                  ))
                : instructors.map(i => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
            </SearchableSelect>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
          <div className="flex items-center space-x-2">
            <div className="w-4 h-4 bg-white border border-gray-300 rounded"></div>
            <span className="text-gray-600">Available</span>
          </div>
          <div className="flex items-center space-x-2">
            <div className="w-4 h-4 bg-yellow-50 border border-gray-300 rounded"></div>
            <span className="text-gray-600">Limited</span>
          </div>
          <div className="flex items-center space-x-2">
            <div className="w-4 h-4 bg-gray-200 border border-gray-300 rounded"></div>
            <span className="text-gray-600">Unavailable</span>
          </div>
        </div>
      </div>

      {!selectedResourceId ? (
        <div className="text-center py-12 bg-white rounded-lg border border-gray-200">
          <div className="text-gray-400 mb-4">
            {selectedResourceType === 'aircraft' ? (
              <Plane className="h-16 w-16 mx-auto mb-2" />
            ) : (
              <User className="h-16 w-16 mx-auto mb-2" />
            )}
          </div>
          <h3 className="text-lg font-medium text-gray-900 mb-2">Select a Resource</h3>
          <p className="text-gray-600">
            Please select {selectedResourceType === 'aircraft' ? 'an aircraft' : 'an instructor'} to view availability
          </p>
        </div>
      ) : (
        <div className="calendar-month-panel overflow-hidden rounded-lg border border-gray-200 bg-white">
          <div className="grid border-b border-gray-200 bg-gray-50" style={{ gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))` }}>
            {visibleWeekDays.map(day => (
              <div
                key={day}
                className="calendar-month-weekday border-r border-gray-200 p-2 text-center text-xs font-semibold text-gray-700 last:border-r-0 sm:p-3 sm:text-sm"
              >
                {day}
              </div>
            ))}
          </div>

          <div className="calendar-month-days grid" style={{ gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))` }}>
            {calendarDays.map((day, index) => {
              const dayWindow = calendarDayWindow(day, 0, 24);
              const occurrences = resourceBookings.filter(period => clipCalendarPeriod(period, dayWindow));
              const dayBookings = occurrences.map(period => period.booking).filter(passesBookingFilters);
              const bookingCount = dayBookings.length;
              const dayDowntime = selectedResourceType === 'aircraft' ? aircraftDowntime.filter(block =>
                block.aircraft_id === selectedResourceId && Date.parse(block.starts_at) < addDays(day, 1).getTime()
                && Date.parse(block.ends_at) > day.getTime()) : [];
              const unavailable = getUnavailablePeriods({ id: selectedResourceId, type: selectedResourceType }, day);
              const reserved = occurrences.filter(({ booking }) => booking.status !== 'cancelled' && !booking.deletedAt && !booking.hasConflict);
              const availabilityStatus = calendarAvailability([...reserved, ...unavailable], calendarDayWindow(day, startHour, endHour));
              const isCurrentMonth = isSameMonth(day, currentDate);
              const isTodayDate = isToday(day);

              return (
                <div
                  key={day.toISOString()}
                  role="button"
                  tabIndex={0}
                  aria-label={`${format(day, 'EEEE, d MMMM yyyy')}: ${bookingCount} booking${bookingCount === 1 ? '' : 's'}, ${availabilityStatus}`}
                  className={`
                    min-h-[74px] p-1 border-r border-b border-gray-200 cursor-pointer transition-colors sm:min-h-[80px] sm:p-2
                    ${getStatusColor(availabilityStatus)}
                    ${!isCurrentMonth ? 'opacity-40' : ''}
                    ${isTodayDate ? 'ring-2 ring-blue-500 ring-inset' : ''}
                    ${(index + 1) % columnCount === 0 ? 'border-r-0' : ''}
                  `}
                  onClick={() => onDayClick(day)}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    onDayClick(day);
                  }}
                >
                  <div className="flex justify-between items-start mb-1">
                    <span
                      className={`calendar-month-date text-sm font-medium ${
                        isTodayDate
                          ? 'bg-blue-600 text-white rounded-full w-6 h-6 flex items-center justify-center'
                          : isCurrentMonth
                          ? 'text-gray-900'
                          : 'text-gray-400'
                      }`}
                    >
                      {format(day, 'd')}
                    </span>
                    {bookingCount > 0 && (
                      <span className="bg-blue-600 text-white text-xs font-semibold px-2 py-0.5 rounded-full">
                        {bookingCount}
                      </span>
                    )}
                  </div>

                  {dayDowntime.map(block => (
                    <span key={block.id} title={block.label} className="mb-1 block truncate rounded bg-violet-100 px-1.5 py-0.5 text-xs font-medium text-violet-900 dark:bg-violet-950 dark:text-violet-100">
                      {block.label}
                    </span>
                  ))}
                  {bookingCount > 0 && (
                    <div className="space-y-1 mt-2">
                      {dayBookings.slice(0, 2).map(booking => (
                        <div
                          key={booking.id}
                          className={`rounded border-l-2 px-1 py-0.5 text-xs ${renderBookingSummary ? '' : 'truncate'} ${getBookingColorClasses(booking)}`}
                          title={`${format(new Date(booking.startTime), 'HH:mm')} - ${format(new Date(booking.endTime), 'HH:mm')}`}
                        >
                          {renderBookingSummary ? renderBookingSummary(booking, selectedResourceType) : format(new Date(booking.startTime), 'HH:mm')}
                        </div>
                      ))}
                      {bookingCount > 2 && (
                        <div className="text-xs text-gray-600 font-medium">
                          +{bookingCount - 2} more
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
