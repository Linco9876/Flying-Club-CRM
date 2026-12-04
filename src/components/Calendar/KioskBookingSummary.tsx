import { useLayoutEffect, useRef } from 'react';

const MIN_NAME_FONT_PX = 8;

interface KioskBookingSummaryProps {
  name: string;
  startTime: string;
  endTime: string;
  secondaryResource?: string;
  fitHeight?: boolean;
}

export function KioskBookingSummary({ name, startTime, endTime, secondaryResource, fitHeight }: KioskBookingSummaryProps) {
  const summaryRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const summary = summaryRef.current;
    const time = timeRef.current;
    const label = nameRef.current;
    if (!fitHeight || !summary || !time || !label) return;

    const fitName = () => {
      const availableHeight = summary.clientHeight - time.offsetHeight;
      if (!summary.clientWidth || availableHeight <= 0) return;

      label.style.removeProperty('font-size');
      label.style.removeProperty('-webkit-line-clamp');
      if (label.offsetHeight <= availableHeight) return;

      // Try wrapping at progressively smaller sizes before shortening the name.
      const preferredSize = parseFloat(getComputedStyle(label).fontSize);
      for (let size = Math.floor(preferredSize * 2) / 2; size > MIN_NAME_FONT_PX; size -= 0.5) {
        label.style.fontSize = `${size}px`;
        if (label.offsetHeight <= availableHeight) return;
      }

      label.style.fontSize = `${MIN_NAME_FONT_PX}px`;
      if (label.offsetHeight > availableHeight) {
        const lineHeight = parseFloat(getComputedStyle(label).lineHeight);
        label.style.webkitLineClamp = String(Math.max(1, Math.floor(availableHeight / lineHeight)));
      }
    };

    const observer = new ResizeObserver(fitName);
    observer.observe(summary);
    fitName();
    return () => observer.disconnect();
  }, [fitHeight, name, startTime, endTime]);

  return (
    <div className="kiosk-booking-summary relative z-10" ref={summaryRef}>
      <div className="kiosk-booking-time tabular-nums" ref={timeRef}>
        <span>{startTime}–</span><wbr /><span>{endTime}</span>
      </div>
      <div className="kiosk-booking-name font-bold" ref={nameRef} title={name}>{name}</div>
      {secondaryResource && <div className="kiosk-booking-detail truncate opacity-90">{secondaryResource}</div>}
    </div>
  );
}
