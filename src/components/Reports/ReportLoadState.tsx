import { PortalSectionLoader } from '../Layout/PortalSectionLoader';

export function ReportLoadState({ label, error, onRetry }: { label: string; error: string | null; onRetry: () => void }) {
  if (!error) return <PortalSectionLoader message={`Loading ${label}`} />;
  return (
    <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
      {error} <button type="button" className="font-semibold underline" onClick={onRetry}>Try again</button>
    </div>
  );
}
