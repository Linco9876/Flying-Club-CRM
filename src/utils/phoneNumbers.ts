interface PhoneNumber {
  display: string;
  href?: string;
}

/** Format recognisable Australian numbers without guessing a missing area or country code. */
export function parsePhoneNumber(value?: string | null): PhoneNumber {
  const original = value?.trim() || '';
  const parts = original.match(/^(\+?[\d\s().\-–—]+?)(?:\s*(?:;ext=|ext\.?\s*|x\s*)(\d{1,10}))?$/i);
  if (!parts) return { display: original };

  const number = parts[1].trim();
  const extension = parts[2];
  const digits = number.replace(/\D/g, '');
  const internationalPrefix = number.startsWith('+') ? '+' : digits.match(/^(0011|00)/)?.[0];
  const international = internationalPrefix
    ? number.replace(/\(0\)/g, '').replace(/\D/g, '').slice(internationalPrefix === '+' ? 0 : internationalPrefix.length)
    : '';
  // Some imports contain 61 without +, or keep the domestic zero after +61.
  const australian = (international || digits).match(/^61(?:0)?([23478]\d{8})$/)?.[1];
  const national = australian ? `0${australian}` : internationalPrefix ? '' : digits;
  const landline = national.match(/^0?([2378])(\d{4})(\d{4})$/);
  const mobile = national.match(/^0?(4\d{2})(\d{3})(\d{3})$/);
  const service = national.match(/^(1300|1800|1900)(\d{3})(\d{3})$/) || national.match(/^(13)(\d{2})(\d{2})$/);
  const local = national.match(/^([2-9]\d{3})(\d{4})$/);
  const withExtension = (display: string, dial?: string): PhoneNumber => ({
    display: extension ? `${display} ext ${extension}` : display,
    href: dial ? `tel:${dial}${extension ? `;ext=${extension}` : ''}` : undefined,
  });

  if (mobile) return withExtension(`0${mobile[1]} ${mobile[2]} ${mobile[3]}`, `+61${mobile.slice(1).join('')}`);
  if (landline) return withExtension(`(0${landline[1]}) ${landline[2]} ${landline[3]}`, `+61${landline.slice(1).join('')}`);
  if (service) return withExtension(service.slice(1).join(' '), national);
  if (local) return withExtension(`${local[1]} ${local[2]}`);

  if (/^[1-9]\d{6,14}$/.test(international)) {
    const display = internationalPrefix === '+'
      ? number
      : `+${number.replace(/^(?:0[\s.-]*0[\s.-]*1[\s.-]*1|0[\s.-]*0)[\s.-]*/, '')}`;
    return withExtension(display, `+${international}`);
  }

  return { display: original };
}

export const formatPhoneNumber = (value?: string | null) => parsePhoneNumber(value).display;

/** Match both the stored number and what people see or copy from the portal. */
export const phoneSearchValues = (...numbers: (string | null | undefined)[]) => numbers.flatMap(value => {
  if (!value?.trim()) return [];
  const display = formatPhoneNumber(value);
  return [value, display, display.replace(/\D/g, '')];
});
