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
    const updateBounds = () => {
      if (!viewport) return;
      const scale = getPortalScale();
      setStyle({ top: viewport.offsetTop / scale, left: viewport.offsetLeft / scale, width: viewport.width / scale, height: viewport.height / scale, bottom: 'auto', right: 'auto' });
    };
    const update = () => {
      updateBounds();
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
    viewport?.addEventListener('scroll', updateBounds);
    window.addEventListener('resize', update);
    return () => {
      cancelAnimationFrame(frame);
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', updateBounds);
      window.removeEventListener('resize', update);
    };
  }, [enabled]);
  return { ref, style };
}
