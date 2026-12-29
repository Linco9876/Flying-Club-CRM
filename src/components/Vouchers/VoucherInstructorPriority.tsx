import React, { useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Users } from 'lucide-react';

interface Props {
  instructors: { id: string; name: string }[];
  selected: string[];
  readiness: (id: string) => { ready: boolean; label: string; detail: string };
  onChange: (orderedIds: string[]) => void;
}

export function VoucherInstructorPriority({ instructors, selected: saved, readiness, onChange }: Props) {
  const names = new Map(instructors.map(person => [person.id, person.name]));
  // Legacy products can reference deleted profiles. Never assign them a rank
  // or discard a stored selection just because the directory omitted it.
  const selected = saved.filter(id => names.has(id));
  const skipped = saved.filter(id => !names.has(id));
  const remaining = instructors.filter(person => !selected.includes(person.id));
  const list = useRef<HTMLOListElement>(null);
  const movedTo = useRef<number | null>(null);
  const [announcement, setAnnouncement] = useState('');

  useLayoutEffect(() => {
    if (movedTo.current === null) return;
    const row = list.current?.children[movedTo.current];
    row?.scrollIntoView({ block: 'nearest' });
    movedTo.current = null;
  }, [saved]);

  const move = (index: number, delta: number) => {
    const next = [...selected];
    const destination = index + delta;
    if (destination < 0 || destination >= next.length) return;
    const [id] = next.splice(index, 1);
    next.splice(destination, 0, id);
    movedTo.current = destination;
    setAnnouncement(`${names.get(id) || 'Instructor'} moved to priority ${destination + 1} of ${next.length}.`);
    onChange([...next, ...skipped]);
  };

  return (
    <section aria-label="Eligible instructors" className="min-w-0 rounded-xl border border-gray-200 p-3 dark:border-[#2c2f36]">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-gray-100">
        <Users className="h-4 w-4" aria-hidden /> Eligible instructors
      </h3>
      <p className="mt-1 text-xs leading-5 text-gray-600 dark:text-gray-300">
        The first available instructor qualified for the aircraft gets the flight. Use the arrows to set priority for this voucher.
      </p>
      <span className="sr-only" role="status">{announcement}</span>
      <div className="mt-3 max-h-80 overflow-y-auto pr-1">
        {selected.length > 0 && (
          <p className="mb-1.5 text-xs font-semibold text-blue-800 dark:text-blue-200">Priority order</p>
        )}
        <ol ref={list} className="space-y-1.5" aria-label="Instructor priority">
          {[...selected, ...remaining.map(person => person.id)].map((id, index) => {
            const chosen = index < selected.length;
            const name = names.get(id)!;
            const status = readiness(id);
            return (
              <li key={id} className={`flex items-center gap-1 rounded-lg border px-2 py-1.5 ${chosen
                ? 'border-blue-200 bg-blue-50 dark:border-blue-400/30 dark:bg-blue-950/20'
                : 'border-gray-200 dark:border-[#2c2f36]'}`}>
                <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2">
                  <input
                    className="h-4 w-4 shrink-0 accent-blue-600"
                    type="checkbox" checked={chosen} aria-label={name}
                    onChange={() => {
                      if (!chosen) movedTo.current = selected.length;
                      setAnnouncement(chosen ? `${name} removed.` : `${name} added at priority ${selected.length + 1}.`);
                      onChange(chosen ? saved.filter(value => value !== id) : [...selected, id, ...skipped]);
                    }}
                  />
                  {chosen && (
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-blue-600 text-xs font-bold text-white">
                      <span className="sr-only">Priority </span>{index + 1}
                    </span>
                  )}
                  <span className="min-w-0">
                    <span className="block break-words text-sm font-semibold text-gray-900 dark:text-gray-100">{name}</span>
                    <span className={`block text-xs leading-4 ${status.ready ? 'text-emerald-800 dark:text-emerald-300' : 'text-amber-800 dark:text-amber-200'}`}>
                      {status.ready ? status.detail : status.label}
                    </span>
                    {!status.ready && <span className="block text-xs text-gray-600 dark:text-gray-300">{status.detail}</span>}
                  </span>
                </label>
                {chosen && selected.length > 1 && (
                  <div className="flex shrink-0 gap-0.5">
                    {([-1, 1] as const).map(delta => {
                      const Arrow = delta === -1 ? ArrowUp : ArrowDown;
                      const action = `Move ${name} ${delta === -1 ? 'up' : 'down'}`;
                      const boundary = index + delta < 0 || index + delta >= selected.length;
                      return (
                        <button
                          key={delta} type="button" aria-label={action} title={action}
                          aria-disabled={boundary}
                          onClick={() => move(index, delta)}
                          className="grid h-11 w-10 place-items-center rounded-lg text-blue-800 hover:bg-blue-100 focus-visible:ring-2 focus-visible:ring-blue-500 aria-disabled:cursor-default aria-disabled:opacity-30 dark:text-blue-200 dark:hover:bg-blue-900"
                        >
                          <Arrow className="h-4 w-4" aria-hidden />
                        </button>
                      );
                    })}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
        {skipped.length > 0 && instructors.length > 0 && (
          <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
            {skipped.length} previous {skipped.length === 1 ? 'selection is' : 'selections are'} no longer in the active instructor list and will be skipped.
          </p>
        )}
        {instructors.length === 0 && <p className="mt-1 text-xs text-amber-800 dark:text-amber-200">Add instructors before this voucher can be issued or sold.</p>}
      </div>
    </section>
  );
}
