import React from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { TrialFlightVoucherProduct } from '../../types';
import { flightUpgradeCents } from '../../../supabase/functions/_shared/trialVoucherUpgrades.ts';

type Props = {
  products: TrialFlightVoucherProduct[];
  editingId?: string;
  flight: Pick<TrialFlightVoucherProduct, 'price' | 'durationMinutes' | 'upgradeProductIds'>;
  onChange: (ids: string[]) => void;
};

const money = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });

export function VoucherUpgradeSettings({ products, editingId, flight, onChange }: Props) {
  const selected = flight.upgradeProductIds ?? [];
  const options = products
    .filter(product => product.id !== editingId)
    .map(product => ({ product, extra: flightUpgradeCents(flight, product) }))
    .filter(({ product, extra }) => (product.isActive && extra > 0) || selected.includes(product.id))
    .sort((a, b) => a.extra - b.extra || a.product.name.localeCompare(b.product.name));

  return (
    <fieldset className="mt-4 min-w-0 rounded-xl border border-gray-200 p-3 dark:border-[#2c2f36]">
      <legend className="sr-only">Flight upgrades</legend>
      <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-gray-100">
        <ArrowUpRight className="h-4 w-4" aria-hidden /> Flight upgrades
      </h3>
      <p className="mt-1 text-xs leading-5 text-gray-600 dark:text-gray-300">
        Offer a longer flight or a different aircraft at checkout. Customers can choose one upgrade and add extras available for that flight.
      </p>
      <div className="mt-3 grid gap-2 lg:grid-cols-2">
        {options.map(({ product, extra }) => {
          const checked = selected.includes(product.id);
          return (
            <label key={product.id} className={`flex min-w-0 cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm ${checked
              ? 'border-blue-300 bg-blue-50 dark:border-blue-400/40 dark:bg-blue-950/30'
              : 'border-gray-200 hover:bg-gray-50 dark:border-[#2c2f36] dark:hover:bg-[#171a21]'}`}>
              <input type="checkbox" checked={checked} className="h-4 w-4 shrink-0 accent-blue-600"
                onChange={() => onChange(checked ? selected.filter(id => id !== product.id) : [...selected, product.id])} />
              <span className="min-w-0 flex-1">
                <span className="block break-words font-semibold text-gray-900 dark:text-gray-100">{product.name}</span>
                <span className="block text-xs text-gray-600 dark:text-gray-300">{product.durationMinutes} min · {money.format(product.price)}</span>
              </span>
              {product.isActive && extra > 0
                ? <span className="shrink-0 font-bold tabular-nums text-blue-800 dark:text-blue-200">+{money.format(extra / 100)}</span>
                : <span className="text-xs font-semibold text-amber-800 dark:text-amber-300">Hidden</span>}
            </label>
          );
        })}
      </div>
      <p className="mt-2 text-xs leading-5 text-gray-500 dark:text-gray-400">
        {flight.price <= 0 ? 'Enter a price to see upgrade options.'
          : options.length === 0 ? 'No higher-priced flights of this length or longer are available.'
          : 'Only bookable, higher-priced flights of the same length or longer appear at checkout. Price differences update automatically.'}
      </p>
    </fieldset>
  );
}
