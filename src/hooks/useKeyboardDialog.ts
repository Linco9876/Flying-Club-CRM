import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { getPortalScale } from '../utils/portalViewport';

/** Fit a modal to the visible viewport, including iOS/Android keyboard changes. */
export function useKeyboardDialog(enabled = true) {
  const ref = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>();
  useEffect(() => {
    if (!enabled) return;
    const viewport = window.visualViewport;
    let frame = 0;
    const update = () => {
      if (viewport) {
        const scale = getPortalScale();
        setStyle({ top: viewport.offsetTop / scale, left: viewport.offsetLeft / scale, width: viewport.width / scale, height: viewport.height / scale, bottom: 'auto', right: 'auto' });
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const focused = document.activeElement;
        if (focused instanceof HTMLElement && ref.current?.contains(focused)) {
          focused.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
        }
      });
    };
    update();
    viewport?.addEventListener('resize', update);
    window.addEventListener('resize', update);
    return () => {
      cancelAnimationFrame(frame);
      viewport?.removeEventListener('resize', update);
      window.removeEventListener('resize', update);
    };
  }, [enabled]);
  return { ref, style };
}
