import { KeyboardDialogFrame } from '../common/KeyboardDialogFrame';
import React, { useEffect, useId, useRef, useState } from 'react';
import { X, UserRound, ChevronRight } from 'lucide-react';
import { getPortalLayoutRect, getPortalScale } from '../../utils/portalViewport';

export interface StudentInfoSection { id: string; label: string }
interface Props {
  title: string;
  name?: string;
  sections: StudentInfoSection[];
  children: React.ReactNode;
  footer: React.ReactNode;
  onClose: () => void;
  onSubmit?: React.FormEventHandler<HTMLFormElement>;
  busy?: boolean;
}

/** Shared presentation for the normal editor and a licence-review deep link. */
export function StudentInfoDialog({ title, name, sections, children, footer, onClose, onSubmit, busy = false }: Props) {
  const titleId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(sections[0]?.id || 'personal');
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    dialog.current?.focus();
    return () => {
      document.documentElement.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, []);

  const jumpTo = (id: string) => {
    const target = scroller.current?.querySelector<HTMLElement>(`[data-student-section="${id}"]`);
    if (!target || !scroller.current) return;
    setActive(id);
    const scale = getPortalScale();
    scroller.current.scrollTop += getPortalLayoutRect(target, scale).top - getPortalLayoutRect(scroller.current, scale).top - 20;
    const heading = target.querySelector<HTMLElement>('h3');
    heading?.setAttribute('tabindex', '-1');
    heading?.focus({ preventScroll: true });
  };

  return (
    <KeyboardDialogFrame className="student-info-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-sm sm:p-4 lg:p-6">
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}
        className="student-info-dialog keyboard-aware-dialog flex min-h-0 w-full flex-col overflow-hidden bg-white shadow-2xl outline-none dark:bg-[#171a21]"
        onKeyDown={event => {
          if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('[role="listbox"]')) {
            event.stopPropagation();
            if (!busy) close.current();
          }
          if (event.key === 'Tab' && !document.querySelector('[role="listbox"]')) {
            const fields = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]') || []).filter(el => el.getClientRects().length && el.tabIndex >= 0);
            const first = fields[0], last = fields[fields.length - 1];
            if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last?.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
          }
        }}>
        <header className="flex shrink-0 items-start gap-3 border-b border-slate-200 px-4 py-4 dark:border-slate-700 sm:px-6 sm:py-5">
          <div className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600 sm:flex dark:bg-blue-950 dark:text-blue-300"><UserRound className="h-5 w-5" /></div>
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-lg font-bold tracking-tight text-slate-950 dark:text-white sm:text-xl">{title}</h2>
            <p className="mt-1 truncate text-sm text-slate-500 dark:text-slate-400">{name || 'Contact details, aviation credentials and account access'}</p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close student information" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50 dark:hover:bg-slate-800"><X className="h-5 w-5" /></button>
        </header>
        <form onSubmit={onSubmit || (event => event.preventDefault())} className="flex min-h-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
            <nav aria-label="Student information sections" className="shrink-0 border-b border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-[#11141a] lg:w-52 lg:overflow-y-auto lg:border-b-0 lg:border-r lg:p-4">
              <label className="flex items-center gap-3 lg:hidden"><span className="shrink-0 text-xs font-semibold text-slate-500">Jump to</span><select aria-label="Jump to section" value={active} onChange={event => jumpTo(event.target.value)} className="min-h-11 min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-base text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-white">{sections.map(section => <option key={section.id} value={section.id}>{section.label}</option>)}</select></label>
              <p className="mb-3 hidden px-2 text-[11px] font-bold uppercase tracking-wider text-slate-400 lg:block">Student information</p>
              <div className="hidden space-y-1 lg:block">{sections.map(section => <button key={section.id} type="button" aria-current={active === section.id ? 'location' : undefined} onClick={() => jumpTo(section.id)} className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-medium ${active === section.id ? 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200' : 'text-slate-600 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'}`}>{section.label}{active === section.id && <ChevronRight className="h-4 w-4 shrink-0" />}</button>)}</div>
            </nav>
            <div ref={scroller} data-student-info-scroll className="student-info-content min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain bg-slate-50/60 p-4 dark:bg-[#11141a] sm:p-6" onScroll={() => {
              const root = scroller.current;
              if (!root) return;
              if (root.scrollTop + root.clientHeight >= root.scrollHeight - 2) {
                setActive(sections[sections.length - 1]?.id || active);
                return;
              }
              const top = root.getBoundingClientRect().top;
              const visible = Array.from(root.querySelectorAll<HTMLElement>('[data-student-section]')).filter(el => el.getBoundingClientRect().top <= top + 90).pop();
              if (visible?.dataset.studentSection) setActive(visible.dataset.studentSection);
            }}>{children}</div>
          </div>
          <footer className="student-info-footer flex shrink-0 items-center justify-end gap-3 border-t border-slate-200 bg-white px-4 py-3 dark:border-slate-700 dark:bg-[#171a21] sm:px-6">
            <p className="mr-auto hidden text-xs text-slate-500 sm:block">Review your changes, then save.</p>{footer}
          </footer>
        </form>
      </div>
    </KeyboardDialogFrame>
  );
}
