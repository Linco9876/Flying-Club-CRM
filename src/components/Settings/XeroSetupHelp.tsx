import React, { useId, useState } from 'react';
import { SearchableSelect } from '../common/SearchableSelect';
import { Info } from 'lucide-react';

interface XeroFieldProps {
  id: string;
  label: string;
  help: string;
  children: React.ReactNode;
}

/** Keep the label beside its help control and open the explanation below the input. */
export function XeroField({ id, label, help, children }: XeroFieldProps) {
  const helpId = useId();
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const open = hovered || pinned;
  return (
    <div className="flex min-w-0 flex-col text-sm">
      <div className="mb-1 flex flex-1 items-center justify-between gap-2">
        <label htmlFor={id} className="font-medium text-gray-800 dark:text-gray-100">
          {label}
        </label>
        <button
          type="button"
          aria-label={`Help: ${label}`}
          aria-expanded={open}
          aria-controls={helpId}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          onFocus={() => setHovered(true)}
          onBlur={() => setHovered(false)}
          onClick={() => {
            setPinned((value) => !value);
            setHovered(false);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              setPinned(false);
              setHovered(false);
            }
          }}
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-gray-600 hover:bg-blue-50 hover:text-blue-700 focus-visible:outline-blue-600 aria-expanded:bg-blue-50 aria-expanded:text-blue-700 dark:text-gray-300"
        >
          <Info className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      {children}
      <div
        id={helpId}
        hidden={!open}
        className="mt-2 rounded-lg bg-blue-50 p-3 leading-relaxed text-gray-700 dark:text-gray-200"
      >
        {help}
      </div>
    </div>
  );
}

interface XeroAccountFieldProps extends Omit<XeroFieldProps, 'children'> {
  accounts: { accountId: string; code: string; name: string }[];
  value: string;
  placeholder: string;
  disabled: boolean;
  onChange: (code: string) => void;
}

export function XeroAccountField({
  accounts,
  value,
  placeholder,
  disabled,
  onChange,
  ...field
}: XeroAccountFieldProps) {
  return (
    <XeroField {...field}>
      <SearchableSelect
        id={field.id}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-11 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
      >
        <option value="">{placeholder}</option>
        {value && !accounts.some((account) => account.code === value) && (
          <option value={value} disabled>
            {value} · Saved code
          </option>
        )}
        {accounts.map((account) => (
          <option key={account.accountId} value={account.code}>
            {account.code} · {account.name}
          </option>
        ))}
      </SearchableSelect>
    </XeroField>
  );
}
