import React, { useState, useEffect } from 'react';
import { getCurrentTimeInMinutes } from '../../utils/timeUtils';

interface CurrentTimeIndicatorProps {
  isVisible: boolean;
  startHour: number;
  endHour: number;
  timeColumnWidth: number;
  verticalLabel?: boolean;
}

export const CurrentTimeIndicator: React.FC<CurrentTimeIndicatorProps> = ({ isVisible, startHour, endHour, timeColumnWidth, verticalLabel = false }) => {
  const [currentMinutes, setCurrentMinutes] = useState(getCurrentTimeInMinutes());

  useEffect(() => {
    if (!isVisible) return;

    const updateTime = () => {
      setCurrentMinutes(getCurrentTimeInMinutes());
    };

    // Update immediately
    updateTime();

    // Update every minute
    const interval = setInterval(updateTime, 60000);

    return () => clearInterval(interval);
  }, [isVisible]);

  if (!isVisible) return null;

  const totalMinutes = (endHour - startHour) * 60;

  if (currentMinutes < startHour * 60 || currentMinutes >= endHour * 60) return null;

  // Calculate position within the calendar grid
  const minutesFromStart = currentMinutes - (startHour * 60);
  const positionPercent = (minutesFromStart / totalMinutes) * 100;
  const timeLabel = `${String(Math.floor(currentMinutes / 60)).padStart(2, '0')}:${String(currentMinutes % 60).padStart(2, '0')}`;

  return (
    <div
      className="absolute left-0 right-0 h-0 pointer-events-none"
      role="img"
      aria-label={`Current time ${timeLabel}`}
      style={{
        top: `${positionPercent}%`,
      }}
    >
      {/* Time indicator line */}
      <div className="absolute z-20 right-0 h-0.5 bg-red-500" style={{ left: timeColumnWidth, top: -1 }} />
      <div className="absolute z-20 w-2 h-2 bg-red-500 rounded-full" style={{ left: timeColumnWidth - 4, top: -4 }} />
      
      {/* Keep the live time badge beside the phone gutter so it doesn't cover hour labels. */}
      <div className={`sticky z-[35] top-0 -translate-y-1/2 ${verticalLabel ? 'flex justify-center' : 'left-1'}`}
        style={{ width: timeColumnWidth - (verticalLabel ? 4 : 8), left: verticalLabel ? timeColumnWidth + 3 : undefined }}>
        <div className={`rounded bg-red-600 text-center font-semibold tabular-nums leading-none text-white shadow-sm ${verticalLabel ? 'whitespace-nowrap px-px py-0.5 text-[9px] [writing-mode:vertical-rl]' : 'py-1 text-xs'}`}>
          {timeLabel}
        </div>
      </div>
    </div>
  );
};
