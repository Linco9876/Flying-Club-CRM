import type { BookingScheduleChangeRow } from "./guestBookingEmails.ts";
import {
  trialVoucherSlotMinutes,
  voucherExpiryLabel,
} from "./trialVoucherTerms.ts";
import { letter, type Row } from "./portalLetter.ts";
type Flight = {
  name?: string;
  duration_minutes?: number;
  email_body?: string;
  booking_instructions?: string;
  description?: string;
};
type Gift = {
  code: string;
  recipient_name?: string;
  send_to_recipient?: boolean;
  expires_at?: string;
  selected_addons?: { name: string; description?: string }[];
};
const greeting = (name?: string) =>
  name?.trim() ? `Hi ${name.trim()},` : "Hello,";
const duration = (product: Flight) =>
  Number(product.duration_minutes) > 0
    ? `${product.duration_minutes} minutes`
    : "";
const productName = (product: Flight) =>
  product.name?.trim() || "Trial instructional flight";
function flightRows(product: Flight): Row[] {
  return [
    ["Flight time", duration(product)],
    [
      "Time at the club",
      duration(product)
        ? trialVoucherSlotMinutes(Number(product.duration_minutes)) + " minutes"
        : "",
    ],
  ];
}

export function voucherMail(
  gift: Gift,
  product: Flight,
  name: string,
  redeemUrl: string,
  sample = false,
) {
  const extras = Array.isArray(gift.selected_addons)
    ? gift.selected_addons.filter((e) => e?.name).map((e) =>
      [e.name, e.description].filter(Boolean).join(" — ")
    )
    : [];
  const instructions = product.booking_instructions?.trim();
  const body = product.email_body?.trim() || product.description?.trim() ||
    "Enjoy a trial flight with a qualified Bendigo Flying Club instructor, including a briefing before take-off.";
  return letter({
    eyebrow: "Trial flight voucher",
    title: sample
      ? "Your test voucher arrived"
      : gift.send_to_recipient
      ? "You’re going flying!"
      : "Your flight voucher is ready",
    preview: productName(product) + " · " + duration(product) +
      " in the air. Your voucher code is inside.",
    intro: [greeting(name), body],
    feature: productName(product),
    rows: [...flightRows(product), [
      "Book by",
      gift.expires_at ? voucherExpiryLabel(gift.expires_at) : "",
    ], ["Extras", extras.join(", ")]],
    code: gift.code,
    sample,
    action: sample
      ? undefined
      : { label: "View voucher or book a flight", url: redeemUrl },
    notes: sample
      ? [
        "This sample confirms the Stripe test payment reached the club’s email service. No action is needed.",
      ]
      : [
        !gift.send_to_recipient
          ? `Giving this as a gift? Forward this email to ${
            gift.recipient_name?.trim() || "the recipient"
          } or open the voucher to download a printable PDF.`
          : "",
        instructions ||
        "Open the voucher to enter the flyer’s details and choose a flight time.",
        "Keep this code private. The flyer can book or make changes with it, without a portal login.",
      ],
  });
}
export function paymentLinkMail(
  name: string,
  product: Flight,
  amount: number,
  checkoutUrl: string,
) {
  const price = new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: "AUD",
  }).format(amount);
  return letter({
    eyebrow: "Trial flight voucher",
    title: "Complete your voucher purchase",
    preview: `Pay ${price} securely to receive your voucher.`,
    intro: [
      greeting(name),
      "Check your flight details below. We’ll send the voucher once payment clears, or on the delivery date you chose.",
    ],
    feature: productName(product),
    rows: [...flightRows(product), ["Total (AUD)", price]],
    action: { label: `Pay ${price} securely`, url: checkoutUrl },
    notes: [
      "Stripe handles your payment. If the link has expired, contact the club for a new one.",
    ],
  });
}

export function bookingMail(input: {
  name: string;
  product: Flight;
  code: string;
  bookingUrl: string;
  calendarUrl?: string;
  date: string;
  arrival: string;
  finish: string;
  slotMinutes?: number;
  audience?: "recipient" | "purchaser";
  updated?: boolean;
  changes?: BookingScheduleChangeRow[];
}) {
  const {
    name,
    product,
    date,
    arrival,
    finish,
    bookingUrl,
    calendarUrl,
    updated,
    changes,
    code,
    audience,
  } = input;
  return letter({
    eyebrow: "Trial flight booking",
    title: updated
      ? "Your flight time has changed"
      : "Your trial flight is booked",
    preview: `${updated ? "Updated" : "Confirmed"} for ${date} at ${arrival}.`,
    intro: [
      greeting(name),
      audience === "recipient"
        ? "A trial flight has been booked for you."
        : audience === "purchaser"
        ? "Your purchase and booking are confirmed."
        : updated
        ? "Here are your new booking details."
        : "We look forward to welcoming you to Bendigo Flying Club.",
    ],
    feature: productName(product),
    rows: [
      ["Date", date],
      ["Arrive (local time)", arrival],
      [
        "Expected finish",
        finish,
      ],
      ["Flight time", duration(product)],
      [
        "Time at the club",
        input.slotMinutes && input.slotMinutes > 0
          ? input.slotMinutes + " minutes"
          : "",
      ],
    ],
    code,
    changes,
    action: { label: "View or reschedule booking", url: bookingUrl },
    secondary: calendarUrl
      ? { label: "Add to calendar", url: calendarUrl }
      : undefined,
    notes: [
      "Please wear comfortable clothing and enclosed shoes. You can reschedule online up to three days before the flight.",
    ],
  });
}

export function incompleteCheckoutMail(name: string, shopUrl: string) {
  return letter({
    eyebrow: "Trial flight",
    title: "Your flight time wasn’t reserved",
    preview: "Choose a new time if you’d still like to fly.",
    intro: [
      greeting(name),
      "We couldn’t confirm payment before the hold on your flight time ended.",
    ],
    feature: "Your booking is incomplete",
    action: { label: "Return to trial flights", url: shopUrl },
    notes: ["If you see a charge, contact the club before paying again."],
  });
}
