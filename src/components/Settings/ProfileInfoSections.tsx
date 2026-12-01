import React, { useEffect, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { StudentInfoSection } from '../Students/StudentInfoDialog';
import { getPortalLayoutRect } from '../../utils/portalViewport';

/** Member-facing version of the student editor's section navigation and cards. */
export function ProfileInfoSections({ sections, initialSection, children }: {
  sections: StudentInfoSection[]; initialSection?: string | null; children: React.ReactNode;
}) {
  const [active, setActive] = useState(initialSection || sections[0]?.id);
  const content = useRef<HTMLDivElement>(null);
  const [headerHeight, setHeaderHeight] = useState(0);
  useEffect(() => {
    const header = document.querySelector('.app-sticky-header');
    if (!header) return;
    const measure = () => setHeaderHeight(getPortalLayoutRect(header).height);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { if (initialSection) setActive(initialSection); }, [initialSection]);
  const sectionKey = sections.map(section => section.id).join('|');
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const panels = Array.from(content.current?.querySelectorAll<HTMLElement>('[data-student-section]') || [])
        .filter(panel => panel.getClientRects().length && sectionKey.split('|').includes(panel.dataset.studentSection || ''));
      if (!panels.length) return;
      const header = document.querySelector('.app-sticky-header');
      const switcher = window.innerWidth < 1024 ? document.querySelector('.settings-section-switcher') : null;
      const readingLine = Math.max(0, header?.getBoundingClientRect().bottom || 0, switcher?.getBoundingClientRect().bottom || 0) + 32;
      let current = panels[0];
      for (const panel of panels) {
        if (panel.getBoundingClientRect().top <= readingLine) current = panel;
      }
      // Short final sections cannot always reach the reading line at the page bottom.
      if (window.scrollY > 0 && window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2) {
        current = panels[panels.length - 1];
      }
      if (current.dataset.studentSection) setActive(current.dataset.studentSection);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    const observer = new ResizeObserver(schedule);
    if (content.current) observer.observe(content.current);
    schedule();
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [sectionKey]);
  const jump = (id: string) => {
    setActive(id);
    const target = content.current?.querySelector<HTMLElement>(`[data-student-section="${id}"]`);
    if (target) {
      const header = document.querySelector<HTMLElement>('.app-sticky-header');
      const switcher = window.innerWidth < 1024 ? document.querySelector<HTMLElement>('.settings-section-switcher') : null;
      // Use the switcher's settled sticky position, not its current position before scrolling.
      // Scroll the page directly so global scroll padding does not add a second offset.
      const clearance = (header?.getBoundingClientRect().height || 0)
        + (switcher?.getBoundingClientRect().height || 0) + 16;
      window.scrollTo({
        top: Math.max(0, window.scrollY + target.getBoundingClientRect().top - clearance),
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      });
    }
    target?.focus({ preventScroll: true });
  };
  return <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[176px_minmax(0,1fr)]">
    <nav aria-label="My information sections" style={{ top: headerHeight + 12 }} className="rounded-2xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-[#11141a] xl:sticky">
      <label className="flex items-center gap-3 xl:hidden"><span className="shrink-0 text-xs font-semibold text-slate-500">Jump to</span><select aria-label="Jump to section" value={active} onChange={event => jump(event.target.value)} className="min-h-11 min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-base text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-white">{sections.map(section => <option key={section.id} value={section.id}>{section.label}</option>)}</select></label>
      <p className="mb-3 hidden px-2 text-[11px] font-bold uppercase tracking-wider text-slate-400 xl:block">My information</p>
      <div className="hidden space-y-1 xl:block">{sections.map(section => <button key={section.id} type="button" aria-current={active === section.id ? 'location' : undefined} onClick={() => jump(section.id)} className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-medium ${active === section.id ? 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200' : 'text-slate-600 hover:bg-slate-200/60 dark:text-slate-300 dark:hover:bg-slate-800'}`}>{section.label}{active === section.id && <ChevronRight className="h-4 w-4 shrink-0" />}</button>)}</div>
    </nav>
    <div ref={content} className="student-info-content flex min-w-0 flex-col gap-5">{children}</div>
  </div>;
}

