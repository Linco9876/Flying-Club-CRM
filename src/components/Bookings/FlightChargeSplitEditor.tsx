import React from 'react';
import { initialFlightChargeSplit, priceFlightChargeSplit, type FlightChargeSplit } from '../../utils/flightChargeSplit';

export function FlightChargeSplitEditor({ value, onChange, hours, gross, methods, showToggle = true }: {
  value: FlightChargeSplit | null; onChange: (value: FlightChargeSplit | null) => void;
  hours: number; gross: number; methods: { id: string; name: string }[]; showToggle?: boolean;
}) {
  const control = 'mt-1 block min-h-14 w-full min-w-0 sm:min-h-11 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-600 dark:bg-gray-900 dark:text-white';
  let preview: ReturnType<typeof priceFlightChargeSplit> | undefined;
  let error = '';
  if (value) { try { preview = priceFlightChargeSplit(value, hours, gross); } catch (e) { error = (e as Error).message; } }
  return <section className="col-span-full rounded-xl border border-blue-200 bg-blue-50 p-4 dark:border-blue-800 dark:bg-blue-950/30">
    {showToggle
      ? <button type="button" className="min-h-11 font-semibold text-blue-700 dark:text-blue-200"
          onClick={() => onChange(value ? null : initialFlightChargeSplit(hours, methods[0]?.id))}>
          {value ? 'Remove split charges' : 'Split charges'}
        </button>
      : <h3 className="mb-2 font-semibold">Split charges</h3>}
    {value && <div className="space-y-3">
      <p className="text-sm">An admin must approve this split before any invoice, prepaid deduction or card payment. Full flight and training hours are retained.</p>
      <label className="block text-sm sm:max-w-48">Split by<select className={control} value={value.basis} onChange={e => onChange({ ...value, basis: e.target.value as 'hours' | 'amount', allocations: value.allocations.map(row => ({ ...row, value: 0 })) })}><option value="hours">Engine time</option><option value="amount">Dollar amount</option></select></label>
      <p className="text-xs text-gray-600 dark:text-gray-300">Time splits divide the complete charge proportionally, including instruction and surcharges.</p>
      {value.allocations.map((row, i) => <div key={i} className="grid grid-cols-2 items-end gap-2 rounded-lg border border-blue-200 p-2.5 sm:grid-cols-[minmax(0,1fr)_7rem_auto] sm:p-3 dark:border-blue-800">
        <label className="col-span-2 min-w-0 text-sm sm:col-span-1">Charge to<select className={control} value={row.destination === 'payment' ? row.paymentMethodId || '' : row.destination} onChange={e => { const selected = e.target.value; const payment = methods.some(m => m.id === selected); onChange({ ...value, allocations: value.allocations.map((r, index) => index === i ? { ...r, destination: payment ? 'payment' : selected as typeof row.destination, paymentMethodId: payment ? selected : undefined } : r) }); }}>
          <option value="">Select method</option>{methods.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}<option value="maintenance">Maintenance</option><option value="bfc_ops">BFC Operations</option><option value="complimentary">Complimentary</option>
        </select></label>
        <label className="min-w-0 text-sm">{value.basis === 'hours' ? 'Hours' : 'Amount ($)'}<input className={control} type="number" inputMode="decimal" min="0" step={value.basis === 'hours' ? '0.1' : '0.01'} value={row.value || ''} onChange={e => onChange({ ...value, allocations: value.allocations.map((r, index) => index === i ? { ...r, value: Number(e.target.value) } : r) })}/></label>
        <button type="button" className="min-h-11 self-end px-2 text-sm text-red-700 disabled:opacity-50 dark:text-red-300" disabled={value.allocations.length <= 2} onClick={() => onChange({ ...value, allocations: value.allocations.filter((_, index) => index !== i) })}>Remove</button>
        {row.destination !== 'payment' && <label className="col-span-full text-sm">Reason<input className={control} maxLength={500} value={row.reason || ''} onChange={e => onChange({ ...value, allocations: value.allocations.map((r, index) => index === i ? { ...r, reason: e.target.value } : r) })}/></label>}
      </div>)}
      <button type="button" disabled={value.allocations.length >= 12} className="min-h-11 text-sm font-semibold text-blue-700 dark:text-blue-200" onClick={() => onChange({ ...value, allocations: [...value.allocations, { destination: 'payment', paymentMethodId: methods[0]?.id, value: 0 }] })}>Add allocation</button>
      {error ? <p role="status" className="text-sm text-amber-800 dark:text-amber-200">{error}</p> : <p className="text-sm font-semibold">Member charge ${preview!.memberAmount.toFixed(2)} · Club-funded ${(gross - preview!.memberAmount).toFixed(2)} · Total ${gross.toFixed(2)}</p>}
    </div>}
  </section>;
}
