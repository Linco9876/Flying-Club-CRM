import React, { type CSSProperties, type HTMLAttributes } from 'react';
import { useKeyboardDialog } from '../../hooks/useKeyboardDialog';

/** Shared overlay that follows the visible viewport when a mobile keyboard opens. */
export function KeyboardDialogFrame({ className = '', style, ...props }: HTMLAttributes<HTMLDivElement>) {
  const viewport = useKeyboardDialog();
  return <div {...props} ref={viewport.ref} className={`keyboard-dialog-frame ${className}`} style={{
    ...style, ...viewport.style,
    '--keyboard-dialog-height': typeof viewport.style?.height === 'number' ? `${viewport.style.height}px` : 'var(--portal-viewport-height)',
  } as CSSProperties} />;
}
