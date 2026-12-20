export function FlightObservations({ observations }: { observations?: string | null }) {
  const text = observations?.trim();
  if (!text) return null;

  return <div className="min-w-0 rounded-lg border border-slate-200 bg-white p-3 text-sm dark:border-slate-700 dark:bg-slate-900">
    <p className="font-semibold">Flight observations</p>
    <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</p>
  </div>;
}
