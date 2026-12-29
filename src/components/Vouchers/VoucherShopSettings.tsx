import React, { useEffect, useState } from 'react';
import { ExternalLink, Save } from 'lucide-react';
import { loadVoucherShopSettings, updateVoucherShopSettings } from '../../lib/voucherShopSettings';
import {
  defaultVoucherShopContent,
  isVoucherImageSource,
  voucherShopContentFrom,
  voucherShopFieldLimit,
  voucherShopFields,
  type VoucherShopField,
} from '../../utils/voucherShopContent';

const sections: { title: string; fields: VoucherShopField[] }[] = [
  { title: 'Introduction', fields: ['headline', 'location', 'introduction'] },
  { title: 'Flight choices', fields: ['flightHeading', 'aircraftHeading', 'durationHeading', 'flightSummary', 'flightDetailsLabel', 'upgradeNote', 'upgradeHeading', 'extrasHeading'] },
  { title: 'Aircraft names and images', fields: ['tecnamLabel', 'tecnamPhoto', 'tecnamPhotoAlt', 'tecnamIcon', 'archerLabel', 'archerPhoto', 'archerPhotoAlt', 'archerIcon'] },
  { title: 'Information and contact', fields: ['faqHeading', 'experienceHeading', 'experienceText', 'deliveryHeading', 'deliveryText', 'redemptionHeading', 'redemptionText', 'contactText'] },
  { title: 'Redeem page', fields: ['redeemHeadline', 'redeemIntroduction', 'redeemBookingHelp'] },
  { title: 'Purchase and delivery', fields: ['buyButton', 'requestButton', 'bookButton', 'manualHelp', 'manualCheckoutHelp', 'bookingHelp', 'scheduleHelp', 'immediateDeliveryWarning'] },
];

const inputClass = 'mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-950 dark:border-[#363b45] dark:bg-[#111827] dark:text-gray-100';

export function VoucherShopSettings() {
  const [draft, setDraft] = useState(defaultVoucherShopContent);
  const [revision, setRevision] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError('');
    setNotice('');
    void loadVoucherShopSettings().then(settings => {
      if (!current) return;
      setDraft(settings.content);
      setRevision(settings.revision);
    }).catch(() => {
      if (!current) return;
      setRevision(null);
      setError('Could not load the public page settings.');
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [reload]);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving || loading || revision === null) return;
    setError('');
    setNotice('');
    const invalidImage = sections.flatMap(section => section.fields).find(key =>
      voucherShopFields[key].type === 'image' && draft[key].trim() && !isVoucherImageSource(draft[key].trim())
    );
    if (invalidImage) {
      const input = document.getElementById(`voucher-shop-${invalidImage}`);
      const section = input?.closest('details');
      if (section) section.open = true;
      input?.focus();
      setError(`${voucherShopFields[invalidImage].label} must be a full HTTPS URL or start with a single slash.`);
      return;
    }

    const normalized = voucherShopContentFrom(draft);
    setSaving(true);
    try {
      const nextRevision = await updateVoucherShopSettings(normalized, revision);
      setDraft(normalized);
      setRevision(nextRevision);
      setNotice('Public page changes saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the public page settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm dark:border-[#2c2f36] dark:bg-[#171a21] sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-gray-950 dark:text-gray-100">Public voucher page</h2>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
            Edit what visitors see. Manage individual flights, prices, extras, email templates and booking instructions under Voucher products.
          </p>
        </div>
        <a href="/trial-flight-gift-vouchers" target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-blue-700 hover:underline dark:text-blue-300">
          View public page <ExternalLink className="h-4 w-4" aria-hidden="true" />
        </a>
      </div>
      {loading ? (
        <p role="status" className="mt-4 text-sm text-gray-600 dark:text-gray-300">Loading settings…</p>
      ) : revision === null ? (
        <div className="mt-4 space-y-2 text-sm">
          <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>
          <button type="button" onClick={() => setReload(value => value + 1)} className="font-semibold text-blue-700 underline dark:text-blue-300">Try again</button>
        </div>
      ) : (
        <form onSubmit={save} className="mt-5 space-y-3">
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Leave a field blank to use its default. For photos and icons, use a public HTTPS image URL or a portal path starting with a slash.
          </p>
          <fieldset disabled={saving} className="space-y-3">
            {sections.map((section, index) => (
              <details key={section.title} open={index === 0} className="rounded-xl border border-gray-200 dark:border-[#2c2f36]">
                <summary className="cursor-pointer px-4 py-3 font-semibold text-gray-950 dark:text-gray-100">{section.title}</summary>
                <div className="grid gap-4 px-4 pb-4 sm:grid-cols-2">
                  {section.fields.map(key => {
                    const field = voucherShopFields[key];
                    const id = `voucher-shop-${key}`;
                    const input = {
                      id,
                      value: draft[key],
                      maxLength: voucherShopFieldLimit(key),
                      className: inputClass,
                      placeholder: field.value,
                      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
                        setDraft(prev => ({ ...prev, [key]: event.target.value }));
                        setNotice('');
                      },
                    };
                    return (
                      <label key={key} htmlFor={id} className={`min-w-0 text-sm font-semibold text-gray-900 dark:text-gray-100 ${field.type === 'paragraph' ? 'sm:col-span-2' : ''}`}>
                        {field.label}
                        {field.type === 'paragraph' ? <textarea rows={3} {...input} /> : <input type="text" {...input} />}
                      </label>
                    );
                  })}
                </div>
              </details>
            ))}
          </fieldset>
          {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
          {notice && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{notice}</p>}
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button type="submit" disabled={saving} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60">
              <Save className="h-4 w-4" aria-hidden="true" /> {saving ? 'Saving…' : 'Save public page'}
            </button>
            <button type="button" disabled={saving} onClick={() => setReload(value => value + 1)} className="min-h-11 rounded-xl border border-gray-200 px-4 text-sm font-semibold text-gray-700 dark:border-[#363b45] dark:text-gray-200">
              Reload saved settings
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
