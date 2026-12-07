import { useEffect } from 'react';

interface KeyboardNavigationOptions {
  onArrowLeft?: () => void;
  onArrowRight?: () => void;
  onArrowUp?: () => void;
  onArrowDown?: () => void;
  onEnter?: () => void;
  onEscape?: () => void;
  enabled?: boolean;
}

export const useKeyboardNavigation = ({
  onArrowLeft,
  onArrowRight,
  onArrowUp,
  onArrowDown,
  onEnter,
  onEscape,
  enabled = true
}: KeyboardNavigationOptions) => {
  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;

      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
        target?.closest('input, textarea, select, [contenteditable="true"], dialog, [role="dialog"], [role="combobox"], [role="listbox"]')) {
        return;
      }

      switch (event.key) {
        case 'ArrowLeft':
          if (!onArrowLeft) break;
          event.preventDefault();
          onArrowLeft();
          break;
        case 'ArrowRight':
          if (!onArrowRight) break;
          event.preventDefault();
          onArrowRight();
          break;
        case 'ArrowUp':
          if (!onArrowUp) break;
          event.preventDefault();
          onArrowUp();
          break;
        case 'ArrowDown':
          if (!onArrowDown) break;
          event.preventDefault();
          onArrowDown();
          break;
        case 'Enter':
          onEnter?.();
          break;
        case 'Escape':
          onEscape?.();
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onArrowLeft, onArrowRight, onArrowUp, onArrowDown, onEnter, onEscape, enabled]);
};
