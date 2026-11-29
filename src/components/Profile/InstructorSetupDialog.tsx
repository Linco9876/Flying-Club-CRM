import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { INSTRUCTOR_SETUP_EVENT } from '../../lib/instructorSetupEvent';
import { StudentInfoDialog } from '../Students/StudentInfoDialog';

export function InstructorSetupDialog() {
  const { user } = useAuth();
  const [person, setPerson] = useState<{ userId: string; name: string } | null>(null);
  const [checked, setChecked] = useState<number[]>([]);
  useEffect(() => {
    const open = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      setPerson(detail); setChecked([]);
    };
    window.addEventListener(INSTRUCTOR_SETUP_EVENT, open);
    return () => window.removeEventListener(INSTRUCTOR_SETUP_EVENT, open);
  }, []);
  if (!person || !(user?.roles?.includes('admin') || user?.role === 'admin')) return null;
  const close = () => setPerson(null);
  const profile = `/students/${person.userId}`;
  const steps = [
    ['Confirm contact details', 'Check their name, email and phone.', profile],
    ['Check qualifications and permissions', 'Review licences, medical, instructor qualifications, aircraft and course authorisations, and review/test permissions.', profile],
    ['Set working hours and availability', 'Add regular roster hours, locations and any absences.', '/settings?tab=roster'],
    ['Check instruction rates', 'Confirm the applicable rates in Billing & Rates.', '/settings?tab=billing'],
    ['Add instructor Xero tracking', 'Choose their Xero Area code in their profile.', profile],
  ];
  return <StudentInfoDialog title="New instructor checklist" name={person.name} sections={[{ id: 'checklist', label: 'Setup checklist' }]} onClose={close}
    footer={<button type="button" onClick={close} className="min-h-11 rounded-lg bg-blue-700 px-5 py-2 text-white">Done / close</button>}>
    <section data-student-section="checklist" className="space-y-5">
      <p className="text-sm text-slate-600 dark:text-slate-400">The instructor role has been saved. Use this checklist to review their setup. These ticks are not saved and closing this window will not create reminders.</p>
      {steps.map(([title, description, link], index) => <div key={title} className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
        <label className="flex items-start gap-3"><input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={checked.includes(index)} onChange={e => setChecked(previous => e.target.checked ? [...previous, index] : previous.filter(i => i !== index))} /><span><span className="font-semibold">{title}</span><span className="mt-1 block text-sm text-slate-600 dark:text-slate-400">{description}</span></span></label>
        <Link to={link} target="_blank" rel="noopener noreferrer" className="ml-8 mt-2 inline-block text-sm text-blue-700 underline dark:text-blue-300">Review details (new tab)</Link>
      </div>)}
    </section>
  </StudentInfoDialog>;
}
