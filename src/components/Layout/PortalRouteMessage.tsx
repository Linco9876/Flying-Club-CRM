import { Link } from 'react-router-dom';

export function PortalRouteMessage({ title, detail, returnTo = '/' }: {
  title: string;
  detail: string;
  returnTo?: string;
}) {
  return (
    <main className="grid min-h-dvh place-items-center bg-slate-50 p-4 dark:bg-slate-950">
      <section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-700 dark:bg-slate-900" aria-labelledby="portal-route-message">
        <h1 id="portal-route-message" className="text-xl font-bold text-slate-950 dark:text-white">{title}</h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{detail}</p>
        <Link to={returnTo} className="mt-5 inline-flex min-h-11 items-center rounded-lg bg-blue-700 px-4 font-semibold text-white hover:bg-blue-800">
          Return to the portal
        </Link>
      </section>
    </main>
  );
}
