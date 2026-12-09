import type { InputHTMLAttributes, ReactNode } from 'react';
import { formatPhoneNumber, parsePhoneNumber } from '../../utils/phoneNumbers';

interface PhoneLinkProps {
  value?: string | null;
  className?: string;
  fallback?: ReactNode;
}

export function PhoneLink({ value, className, fallback }: PhoneLinkProps) {
  const { display, href } = parsePhoneNumber(value);
  return href ? (
    <a href={href} className={`rounded-sm underline decoration-current/50 underline-offset-4 hover:decoration-current focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${className || ''}`}>
      {display}
    </a>
  ) : <span className={className}>{display || fallback}</span>;
}

interface PhoneInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange'> {
  value: string;
  onValueChange: (value: string) => void;
}

export function PhoneInput({ value, onValueChange, onBlur, ...props }: PhoneInputProps) {
  return (
    <input {...props} type="tel" value={value} onChange={event => onValueChange(event.target.value)}
      onBlur={event => {
        const formatted = formatPhoneNumber(event.currentTarget.value);
        if (formatted !== event.currentTarget.value) onValueChange(formatted);
        onBlur?.(event);
      }} />
  );
}
