export const voucherShopFields = {
  location: { label: 'Location', value: 'Bendigo Airport, Victoria', type: 'text' },
  headline: { label: 'Headline', value: 'Give them the pilot’s seat.', type: 'text' },
  introduction: { label: 'Introduction', value: 'A trial flight gift voucher is a first flying lesson with a qualified Bendigo Flying Club instructor. No flying experience needed.', type: 'paragraph' },
  flightHeading: { label: 'Flight selection heading', value: 'Choose a flight', type: 'text' },
  aircraftHeading: { label: 'Aircraft selector label', value: 'Aircraft', type: 'text' },
  durationHeading: { label: 'Duration selector label', value: 'Time in the air', type: 'text' },
  flightSummary: { label: 'Flight summary', value: 'One participant with an instructor', type: 'paragraph' },
  flightDetailsLabel: { label: 'Flight details label', value: 'Flight details', type: 'text' },
  upgradeNote: { label: 'Voucher upgrade note', value: 'The recipient can upgrade to a longer flight or a different aircraft when booking, subject to availability. Contact Bendigo Flying Club to arrange it.', type: 'paragraph' },
  upgradeHeading: { label: 'Checkout upgrade heading', value: 'Upgrade your flight', type: 'text' },
  extrasHeading: { label: 'Extras heading', value: 'Optional extras', type: 'text' },
  faqHeading: { label: 'Information section heading', value: 'Good to know', type: 'text' },
  experienceHeading: { label: 'Flight experience heading', value: 'What happens on the day?', type: 'text' },
  experienceText: { label: 'Flight experience', value: 'Meet your instructor for a safety briefing, then take the pilot’s seat for your flight. Your instructor may let you follow through on the controls when conditions allow. Afterwards, ask us anything about learning to fly.', type: 'paragraph' },
  deliveryHeading: { label: 'Gift delivery question', value: 'How is the gift delivered?', type: 'text' },
  deliveryText: { label: 'Gift delivery answer', value: 'Get the voucher by email to print or forward. You can also email it directly to the recipient and pick when it should arrive.', type: 'paragraph' },
  redemptionHeading: { label: 'Booking question', value: 'How does the recipient book?', type: 'text' },
  redemptionText: { label: 'Booking answer', value: 'They can use the code in their email to choose an available flight time.', type: 'paragraph' },
  redeemHeadline: { label: 'Redeem page headline', value: 'Redeem your flight voucher.', type: 'text' },
  redeemIntroduction: { label: 'Redeem page introduction', value: 'Have the code from your voucher email handy. We’ll guide you through choosing a time for your trial flight.', type: 'paragraph' },
  redeemBookingHelp: { label: 'Redeem page booking help', value: 'Online bookings are available from two days ahead. If you’d like to fly today or tomorrow, call the club to check availability.', type: 'paragraph' },
  contactText: { label: 'Contact prompt', value: 'Questions about a flight or a voucher?', type: 'text' },
  buyButton: { label: 'Buy voucher button', value: 'Buy a gift voucher', type: 'text' },
  requestButton: { label: 'Request voucher button', value: 'Request a gift voucher', type: 'text' },
  bookButton: { label: 'Book a time button', value: 'Book a flight time instead', type: 'text' },
  manualHelp: { label: 'Manual request guidance', value: 'The club will help arrange payment and email delivery.', type: 'paragraph' },
  manualCheckoutHelp: { label: 'Manual request form guidance', value: 'The club will confirm payment and issue your voucher. Sending this request does not charge you.', type: 'paragraph' },
  bookingHelp: { label: 'Choose a flight time guidance', value: 'The selected time is held for 10 minutes once checkout opens. Your booking is created after payment succeeds.', type: 'paragraph' },
  scheduleHelp: { label: 'Scheduled delivery guidance', value: 'Leave blank to send the voucher once payment is confirmed.', type: 'paragraph' },
  immediateDeliveryWarning: { label: 'Immediate delivery message', value: 'The recipient will receive the voucher as soon as payment is confirmed. Set a delivery date if it’s a surprise for later.', type: 'paragraph' },
  tecnamLabel: { label: 'Tecnam display name', value: '', type: 'text' },
  tecnamPhoto: { label: 'Tecnam photograph URL', value: '/trial-flight-bendigo.webp', type: 'image' },
  tecnamPhotoAlt: { label: 'Tecnam photograph description', value: 'A Bendigo Flying Club Tecnam on the tarmac at sunset', type: 'text' },
  tecnamIcon: { label: 'Tecnam icon URL', value: '/voucher-aircraft/tecnam-icon.webp', type: 'image' },
  archerLabel: { label: 'Archer display name', value: '', type: 'text' },
  archerPhoto: { label: 'Archer photograph URL', value: '/voucher-aircraft/archer.webp', type: 'image' },
  archerPhotoAlt: { label: 'Archer photograph description', value: 'Bendigo Flying Club’s Piper Archer VH-BIU on the tarmac', type: 'text' },
  archerIcon: { label: 'Archer icon URL', value: '/voucher-aircraft/archer-icon.webp', type: 'image' },
} as const;

export type VoucherShopField = keyof typeof voucherShopFields;
export type VoucherShopContent = Record<VoucherShopField, string>;

const fieldKeys = Object.keys(voucherShopFields) as VoucherShopField[];
export const defaultVoucherShopContent = Object.fromEntries(
  fieldKeys.map(key => [key, voucherShopFields[key].value])
) as VoucherShopContent;

export const voucherShopFieldLimit = (key: VoucherShopField) => {
  const { type } = voucherShopFields[key];
  return type === 'image' ? 1500 : type === 'paragraph' ? 1400 : 120;
};

export function isVoucherImageSource(value: string) {
  if (/^\/(?![/\\])[^\s\\]*$/.test(value)) return true;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function voucherShopContentFrom(value: unknown): VoucherShopContent {
  const record = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const content = { ...defaultVoucherShopContent };
  for (const key of fieldKeys) {
    const entry = record[key];
    if (typeof entry !== 'string') continue;
    const cleaned = entry.trim();
    if (cleaned.length > voucherShopFieldLimit(key)) continue;
    if (!cleaned && voucherShopFields[key].value) continue;
    if (voucherShopFields[key].type === 'image' && !isVoucherImageSource(cleaned)) continue;
    content[key] = cleaned;
  }
  return content;
}
