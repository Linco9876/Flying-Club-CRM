import {
  trialVoucherSlotMinutes,
  voucherExpiryLabel,
} from "./trialVoucherTerms.ts";
import type { BookingScheduleChangeRow } from "./guestBookingEmails.ts";

export type FlightMail = { html: string; text: string };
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
const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[c]!),
  );
const safe = (value: string) =>
  escape(value).replaceAll("{", "&#123;").replaceAll("}", "&#125;");
const table =
  'role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"';
const p = (value: string) =>
  `<p style="margin:0 0 16px;color:#304561;font-size:16px;line-height:1.55">${
    safe(value).replace(/\r?\n/g, "<br>")
  }</p>`;
const greeting = (name?: string) =>
  name?.trim() ? `Hi ${name.trim()},` : "Hello,";
const duration = (product: Flight) =>
  Number(product.duration_minutes) > 0
    ? `${product.duration_minutes} minutes`
    : "";
const productName = (product: Flight) =>
  product.name?.trim() || "Trial instructional flight";
type Row = [string, string];
type Action = { label: string; url: string };
function link({ label, url }: Action, primary = false) {
  const parsed = new URL(url);
  if (
    parsed.protocol !== "https:" &&
    !(parsed.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname))
  ) {
    throw new Error("An email link must use HTTPS");
  }
  const href = safe(parsed.href);
  if (!primary) {
    return `<a style="color:#164fbb;font-weight:700" href="${href}">${
      safe(label)
    }</a>`;
  }
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 auto"><tr>
    <td bgcolor="#154ac2" align="center" style="border-radius:9px;mso-padding-alt:15px 24px">
      <a href="${href}" style="display:block;padding:15px 24px;line-height:20px;font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none">${
    safe(label)
  }</a>
    </td></tr></table>`;
}

interface Letter {
  eyebrow: string;
  title: string;
  preview: string;
  intro: string[];
  feature: string;
  rows?: Row[];
  changes?: BookingScheduleChangeRow[];
  code?: string;
  action?: Action;
  secondary?: Action;
  notes?: string[];
  sample?: boolean;
}
function letter(input: Letter): FlightMail {
  const {
    title,
    eyebrow,
    preview,
    intro,
    feature,
    code,
    action,
    secondary,
    sample,
  } = input;
  const rows = (input.rows || []).filter(([, v]) => v);
  const changes = input.changes || [];
  const notes = (input.notes || []).filter(Boolean);
  const notice =
    "TEST ONLY · No money charged. No valid voucher or reservation.";
  const help = "Bendigo Flying Club";
  const text = [
    ...(sample ? [notice] : []),
    title,
    ...intro,
    feature,
    ...rows.map(([label, value]) => label + " · " + value),
    ...(changes.length
      ? [
        "What changed",
        ...changes.map((c) => c.label + " · " + c.before + " → " + c.after),
      ]
      : []),
    ...(code ? ["Voucher code · " + code] : []),
    ...[action, secondary].flatMap((a) => a ? [a.label + "\n" + a.url] : []),
    ...notes,
    help + "\nbfc@bendigoflyingclub.com.au · (03) 5443 8395",
  ].join("\n\n");
  // Solid colours and table-based buttons also work in Windows Outlook.
  const html = `<!doctype html>
<html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>@media only screen and (max-width:480px){.pad{padding-left:18px!important;padding-right:18px!important}.title{font-size:25px!important}.voucher{font-size:19px!important;letter-spacing:0!important}.gutter{padding:8px 4px!important}}</style></head>
<body style="margin:0;padding:0;background-color:#edf2f8;font-family:Arial,Helvetica,sans-serif;color:#102745">
<div style="display:none;font-size:1px;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${
    safe(sample ? notice : preview)
  }</div>
<table ${table} bgcolor="#edf2f8"><tr><td align="center" class="gutter" style="padding:24px 10px">
<!--[if mso]><table role="presentation" align="center" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
<table ${table} bgcolor="#ffffff" style="max-width:600px;table-layout:fixed;border-radius:16px;overflow:hidden;text-align:left;font-family:Arial,Helvetica,sans-serif;word-wrap:break-word;overflow-wrap:anywhere">
<tr><td bgcolor="#0a203e" class="pad" style="padding:24px 32px 26px;border-bottom:4px solid #f6c544">
<table data-bfc-email-branding-slot="true" ${table}><tr><td>Bendigo Flying Club</td></tr></table>
<p style="margin:22px 0 8px;color:#ffda6c;font-size:12px;letter-spacing:1.7px;font-weight:bold;text-transform:uppercase">${
    safe(eyebrow)
  }</p>
<h1 class="title" style="margin:0;color:#ffffff;font-size:30px;line-height:1.18;font-weight:bold">${
    safe(title)
  }</h1>
</td></tr>
${
    sample
      ? `<tr><td class="pad" bgcolor="#fff1c8" style="padding:14px 32px;font-size:15px;line-height:1.5;color:#603500;font-weight:bold">${notice}</td></tr>`
      : ""
  }
<tr><td class="pad" style="padding:26px 32px 0">
${intro.map(p).join("")}
<table ${table} bgcolor="#f2f6fb" style="border:1px solid #d6e1ee;border-radius:12px;table-layout:fixed">
<tr><td colspan="2" style="padding:18px 16px 14px;font-weight:bold;color:#102745;font-size:19px;line-height:1.4">${
    safe(feature)
  }</td></tr>
${
    rows.map(([label, value]) =>
      `<tr><td valign="top" style="padding:11px 4px 11px 16px;border-top:1px solid #d6e1ee;font-size:14px;color:#425877;line-height:1.4">${
        safe(label)
      }</td><td align="right" style="padding:11px 16px 11px 4px;border-top:1px solid #d6e1ee;font-size:15px;font-weight:bold;color:#102745;line-height:1.4">${
        safe(value)
      }</td></tr>`
    ).join("")
  }
${
    code
      ? `<tr><td colspan="2" align="center" style="padding:16px 4px;border-top:1px dashed #a4b6ce;color:#425877;font-size:13px">Voucher code<br>
<strong class="voucher" style="display:inline-block;padding-top:6px;font-size:22px;letter-spacing:1px;line-height:1.35;color:#102745;font-family:Consolas,monospace">${
        safe(code)
      }</strong></td></tr>`
      : ""
  }
</table>
${
    changes.length
      ? `<h2 style="margin:20px 0 10px;font-size:17px;color:#102745">What changed</h2>${
        changes.map((c) => p(c.label + " · " + c.before + " → " + c.after))
          .join("")
      }`
      : ""
  }
</td></tr>
${
    action
      ? `<tr><td align="center" class="pad" style="padding:22px 32px 0">${
        link(action, true)
      }${
        secondary
          ? `<p style="margin:16px 0 0;font-size:15px;line-height:1.5">${
            link(secondary)
          }</p>`
          : ""
      }</td></tr>`
      : ""
  }
<tr><td class="pad" style="padding:22px 32px 8px">${
    notes.map(p).join("")
  }</td></tr>
<tr><td class="pad" bgcolor="#f7f9fc" style="padding:18px 32px;border-top:1px solid #e0e8f1;font-size:14px;line-height:1.7;color:#465c77">
<strong style="color:#102745">Need a hand?</strong><br>
<a href="mailto:bfc@bendigoflyingclub.com.au" style="color:#164fbb">bfc@bendigoflyingclub.com.au</a> &nbsp;
<a href="tel:+61354438395" style="color:#164fbb;white-space:nowrap">(03) 5443 8395</a>
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
  return { html, text };
}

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
