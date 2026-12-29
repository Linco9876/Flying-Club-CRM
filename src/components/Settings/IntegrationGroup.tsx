import React from 'react';
import { ChevronDown } from 'lucide-react';

interface IntegrationGroupProps {
  title: string;
  description: string;
  initialOpen?: boolean;
  onOpen?: () => void;
  id?: string;
  notice?: string;
  children: React.ReactNode;
}

// Native disclosures preserve keyboard behaviour and any edits inside a closed group.
export function IntegrationGroup({
  title,
  description,
  initialOpen,
  onOpen,
  id,
  notice,
  children,
}: IntegrationGroupProps) {
  return (
    <details
      id={id}
      open={initialOpen}
      onToggle={(event) => {
        if (event.target === event.currentTarget && event.currentTarget.open) onOpen?.();
      }}
      className="group/setting min-w-0 scroll-mt-40"
    >
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 rounded-lg px-4 py-4 hover:bg-gray-50 focus-visible:outline-blue-600 sm:px-5 dark:hover:bg-slate-800 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-base font-semibold text-gray-900 dark:text-gray-100">{title}</span>
            {notice && <span className="text-sm font-medium text-amber-800 dark:text-amber-300">{notice}</span>}
          </span>
          <span className="mt-0.5 block text-sm text-gray-600 dark:text-gray-300">{description}</span>
        </span>
        <ChevronDown aria-hidden="true" className="h-5 w-5 shrink-0 text-gray-500 group-open/setting:rotate-180" />
      </summary>
      <div className="min-w-0 px-4 pb-5 sm:px-5">{children}</div>
    </details>
  );
}
