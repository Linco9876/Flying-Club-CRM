import React, { useId } from 'react';
import { ChevronDown, Link2 } from 'lucide-react';

interface IntegrationSwitchProps {
  title: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
  children: React.ReactNode;
}

export function IntegrationSwitch({ title, checked, disabled, onChange, children }: IntegrationSwitchProps) {
  const descriptionId = useId();
  return (
    <label className="flex min-h-12 items-center justify-between gap-4 py-3.5 text-sm has-[:enabled]:cursor-pointer">
      <span className="min-w-0">
        <span className="block font-semibold text-gray-900 dark:text-gray-100">{title}</span>
        <span id={descriptionId} className="mt-1 block max-w-3xl leading-relaxed text-gray-600 dark:text-gray-300">
          {children}
        </span>
      </span>
      <span className="relative inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          aria-label={title}
          aria-describedby={descriptionId}
          onChange={(event) => onChange(event.target.checked)}
          className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed forced-colors:opacity-100"
        />
        <span
          aria-hidden="true"
          className="flex h-6 w-11 items-center rounded-full bg-slate-500 p-1 transition-colors peer-checked:bg-blue-600 peer-disabled:opacity-50 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-blue-600 forced-colors:hidden"
        >
          <span
            className={`block h-4 w-4 rounded-full bg-[#fff] shadow-sm motion-safe:transition-transform ${checked ? 'translate-x-5' : ''}`}
          />
        </span>
      </span>
    </label>
  );
}

export function IntegrationNote({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details className="group/note rounded-lg border border-gray-200 bg-gray-50 text-sm dark:border-slate-700 dark:bg-slate-800">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-3 py-2 font-medium text-gray-800 focus-visible:outline-blue-600 dark:text-gray-100 [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 group-open/note:rotate-180" />
      </summary>
      <div className="space-y-2 px-3 pb-3 leading-relaxed text-gray-600 dark:text-gray-300">{children}</div>
    </details>
  );
}

interface ConnectionDetailsProps {
  account: string;
  connectedAt?: string | null;
  description: string;
  children: React.ReactNode;
}

export function ConnectionDetails({ account, connectedAt, description, children }: ConnectionDetailsProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 text-sm">
      <div className="flex min-w-0 flex-1 basis-72 items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300">
          <Link2 className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 break-words text-gray-600 dark:text-gray-300">
          <p className="font-semibold text-gray-900 dark:text-gray-100">{account}</p>
          {connectedAt && (
            <p className="mt-0.5">
              Connected{' '}
              {new Date(connectedAt).toLocaleDateString('en-AU', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
              })}
            </p>
          )}
          <p className="mt-1 max-w-2xl leading-relaxed">{description}</p>
        </div>
      </div>
      {children}
    </div>
  );
}
