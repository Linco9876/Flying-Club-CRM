import type { ReactNode } from 'react';
import { MapPin, Plane } from 'lucide-react';
import './PublicVoucherPage.css';

export const voucherPageActionClass = 'inline-flex min-h-12 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-blue-800 hover:underline sm:px-3 sm:text-base';
export const voucherPagePanelClass = 'min-w-0 self-start rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-8';
export const voucherPageFieldClass = 'input mt-1.5 min-h-12 text-base';
export const voucherPagePrimaryClass = 'inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 py-3 text-base font-bold text-white transition hover:bg-blue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:opacity-60';

export function PublicVoucherPage({ actions, children }: { actions: ReactNode; children: ReactNode }) {
  return (
    <div className="public-voucher-page min-h-screen bg-slate-50 text-slate-950">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3 sm:px-8">
          <a href="https://www.bendigoflyingclub.com.au/" className="inline-flex items-center gap-3 rounded-lg text-sm font-bold sm:text-base">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-blue-700 text-white"><Plane className="h-5 w-5" aria-hidden="true" /></span>
            Bendigo Flying Club
          </a>
          {actions}
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-5 pb-14 pt-7 sm:px-8 sm:pt-11">
        {children}
      </main>
    </div>
  );
}

export function VoucherPageIntro({ location, title, description }: { location: string; title: string; description: string }) {
  return (
    <>
      <p className="mb-3 inline-flex items-center gap-2 text-sm font-semibold text-blue-800">
        <MapPin className="h-4 w-4" aria-hidden="true" /> {location}
      </p>
      <h1 id="voucher-title" className="max-w-xl text-5xl font-bold leading-[1.04] tracking-tight text-slate-950 sm:text-6xl lg:text-7xl">
        {title}
      </h1>
      <p className="mt-4 max-w-lg text-lg leading-relaxed text-slate-700 sm:text-xl">
        {description}
      </p>
    </>
  );
}

export function VoucherPagePhoto({ src, alt, width, height }: { src: string; alt: string; width: number; height: number }) {
  return (
    <figure className="overflow-hidden rounded-2xl bg-slate-200">
      <img
        src={src}
        referrerPolicy="no-referrer"
        alt={alt}
        width={width}
        height={height}
        {...{ fetchpriority: 'high' }}
        className="aspect-[2/1] w-full object-cover object-[center_68%] sm:aspect-[16/9] lg:aspect-[4/3]"
      />
    </figure>
  );
}
