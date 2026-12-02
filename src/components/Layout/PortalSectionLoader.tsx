import React from 'react';

interface PortalSectionLoaderProps {
  floating?: boolean;
  message?: string;
  detail?: string;
}

export const PortalSectionLoader: React.FC<PortalSectionLoaderProps> = ({
  floating = false,
  message = 'Loading this section',
  detail = 'Preparing the latest club information...',
}) => (
  <div
    className={`portal-section-loader ${floating ? 'pointer-events-none absolute inset-0 z-20 flex items-start justify-center px-4 pt-24 sm:pt-32' : 'flex min-h-[22rem] items-center justify-center p-4 sm:p-8'}`}
    role="status"
    aria-live="polite"
  >
    <div className="flex w-full max-w-sm flex-col items-center rounded-xl border border-slate-200 bg-white px-5 py-6 text-center dark:border-slate-700 dark:bg-slate-900">
      <span aria-hidden="true" className="h-5 w-5 rounded-full border-2 border-blue-200 border-t-blue-700 motion-safe:animate-spin dark:border-blue-400/25 dark:border-t-blue-300" />
      <h2 className="mt-3 text-base font-semibold text-slate-950 dark:text-slate-50">{message}</h2>
      <p className="mt-1 text-sm leading-6 text-slate-600 dark:text-slate-300">{detail}</p>
    </div>
  </div>
);
