import { useLayoutEffect, useRef } from 'react';
import { addDays, eachDayOfInterval, endOfMonth, format, isSameDay, isToday, startOfMonth, startOfWeek } from 'date-fns';
import { ChevronDown, ChevronLeft, ChevronRight, Plus, Search } from 'lucide-react';

interface Props {
  date: Date;
  weekStartsOn: 0 | 1;
  monthOnly: boolean;
  onDate: (date: Date) => void;
  onChooseDate: () => void;
  onNewBooking: () => void;
  onFindSlot: () => void;
}

export function MobileCalendarDateStrip({ date, onDate }: Pick<Props, 'date' | 'onDate'>) {
  const strip = useRef<HTMLDivElement>(null);
  const selected = useRef<HTMLButtonElement>(null);
  const days = eachDayOfInterval({ start: startOfMonth(date), end: endOfMonth(date) });

  useLayoutEffect(() => {
    const container = strip.current;
    const button = selected.current;
    if (!container || !button) return;
    // Scroll the strip only. scrollIntoView would also move the page timeline.
    const bounds = container.getBoundingClientRect();
    const target = button.getBoundingClientRect();
    if (target.left < bounds.left || target.right > bounds.right) {
      container.scrollLeft += target.left - bounds.left - (bounds.width - target.width) / 2;
    }
  }, [date]);

  return <div ref={strip} role="group" aria-label={`${format(date, 'MMMM yyyy')} dates`}
    className="calendar-month-strip flex min-w-0 gap-0.5 overflow-x-auto overscroll-x-contain">
    {days.map(day => {
      const active = isSameDay(day, date);
      const today = isToday(day);
      return <button key={format(day, 'yyyy-MM-dd')} ref={active ? selected : undefined} type="button"
        aria-label={format(day, 'EEEE d MMMM yyyy')} aria-pressed={active} aria-current={today ? 'date' : undefined}
        onClick={() => onDate(day)}
        className={`flex min-h-11 w-11 shrink-0 flex-col items-center justify-center rounded-lg text-[10px] ${active ? 'bg-blue-600 font-bold text-white' : today ? 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-200' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`}>
        {format(day, 'EEE')}<span className="text-sm font-semibold leading-4">{format(day, 'd')}</span>
      </button>;
    })}
  </div>;
}

export function MobileCalendarNavigation({ date, weekStartsOn, monthOnly, onDate, onChooseDate, onNewBooking, onFindSlot }: Props) {
  const start = startOfWeek(date, { weekStartsOn });
  return <div className="mobile-calendar-navigation space-y-1 md:hidden">
    <div className="flex min-w-0 items-center gap-1">
      <button type="button" onClick={onChooseDate} aria-haspopup="dialog" aria-label="Choose calendar date"
        className="flex min-h-11 min-w-0 flex-1 items-center gap-1 rounded-lg text-left text-sm font-bold text-slate-950 dark:text-white">
        <span className="truncate">{format(date, monthOnly ? 'MMMM yyyy' : 'MMM yyyy')}</span><ChevronDown size={14} className="shrink-0" />
      </button>
      {!monthOnly && <>
        <button type="button" aria-label="Previous week" onClick={() => onDate(addDays(date, -7))} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg"><ChevronLeft size={18} /></button>
        <button type="button" aria-label="Next week" onClick={() => onDate(addDays(date, 7))} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg"><ChevronRight size={18} /></button>
      </>}
      <button type="button" aria-label="Find available time" title="Find available time" onClick={onFindSlot} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-blue-700 dark:text-blue-200"><Search size={18} /></button>
      <button type="button" data-calendar-compact-control onClick={onNewBooking} className="flex min-h-11 shrink-0 items-center gap-1 rounded-lg bg-blue-600 px-2 text-sm font-semibold text-white"><Plus size={16} /> Book</button>
    </div>
    {monthOnly ? <MobileCalendarDateStrip date={date} onDate={onDate} /> :
      <div className="calendar-week-strip grid grid-cols-7 gap-1" aria-label="Calendar week">
        {Array.from({ length: 7 }, (_, index) => addDays(start, index)).map(day => <button
          key={format(day, 'yyyy-MM-dd')} type="button" aria-label={format(day, 'EEEE d MMMM yyyy')}
          aria-pressed={isSameDay(day, date)} aria-current={isToday(day) ? 'date' : undefined} onClick={() => onDate(day)}
          className={`flex min-h-11 min-w-0 flex-col items-center justify-center rounded-lg text-[10px] ${isSameDay(day, date) ? 'bg-blue-600 font-bold text-white shadow-sm' : 'text-slate-600 hover:bg-blue-50 dark:text-slate-300 dark:hover:bg-slate-800'}`}
        ><span>{format(day, 'EEEEE')}</span><span className={`text-sm font-semibold ${isToday(day) && !isSameDay(day, date) ? 'text-blue-700 dark:text-blue-300' : ''}`}>{format(day, 'd')}</span></button>)}
      </div>}
  </div>;
}
