import React from 'react';

interface PortalSectionLoaderProps {
  message?: string;
  detail?: string;
  compact?: boolean;
}

export const PortalSectionLoader: React.FC<PortalSectionLoaderProps> = ({
  message = 'Opening this page',
  detail,
  compact = false,
}) => (
  <div className={`portal-section-loader ${compact ? '' : 'flex min-h-60 items-start justify-center p-4 pt-10 sm:p-8 sm:pt-16'}`} role="status">
    <div className="flex w-full max-w-md items-start gap-3 rounded-2xl border border-blue-100 bg-white px-4 py-4 text-left shadow-sm dark:border-slate-700 dark:bg-slate-900 sm:px-5">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300" aria-hidden="true">
        <span className="h-4 w-4 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin" />
      </span>
      <div className="min-w-0 self-center">
        <p className="text-sm font-semibold text-slate-950 dark:text-slate-50">{message}</p>
        {detail && <p className="mt-1 text-xs leading-5 text-slate-600 dark:text-slate-300">{detail}</p>}
      </div>
    </div>
  </div>
);

export const PortalBootScreen = ({ message = 'Opening the portal' }: { message?: string }) => (
  <div role="status" className="portal-boot-screen grid min-h-dvh place-items-center px-6 text-white">
    <div className="portal-boot-content">
      <img src={`${import.meta.env.BASE_URL}favicon.svg`} width="56" height="56" alt="" />
      <p className="portal-boot-name">Bendigo Flying Club</p>
      <p className="portal-boot-label">{message}</p>
      <div className="portal-boot-track" aria-hidden="true"><span /></div>
    </div>
  </div>
);

export const PortalActionLoader = ({ message }: { message: string }) => (
  <div className="pointer-events-none fixed inset-x-4 bottom-20 z-[80] mx-auto max-w-fit">
    <PortalSectionLoader compact message={message} />
  </div>
);
