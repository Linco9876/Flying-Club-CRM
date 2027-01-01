import {
  assert,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from "jsr:@std/assert@1";
import {
  bookingMail,
  incompleteCheckoutMail,
  paymentLinkMail,
  voucherMail,
} from "./trialVoucherMail.ts";
import {
  brandPortalEmailHtml,
  DEFAULT_PORTAL_EMAIL_BRANDING,
} from "./emailBranding.ts";
const product = { name: "Tecnam", duration_minutes: 40 };
const url = "https://example.invalid/book?voucherCode=DEMO&lang=en";
Deno.test("Issued voucher is readable with images off and in plain text for all six options", async () => {
  for (const name of ["Tecnam", "PA-28 Archer"]) {
    for (const [duration_minutes, slot] of [[20, 45], [40, 75], [60, 90]]) {
      const result = voucherMail(
        {
          code: "DEMO",
          recipient_name: "Alex",
          expires_at: "2030-01-01T12:59:59Z",
          selected_addons: [{ name: "Video", description: "A copy to keep" }],
        },
        {
          name,
          duration_minutes,
          booking_instructions: "Pick a date",
          email_body: "Enjoy your flight!",
        },
        "<Pat>",
        url,
      );
      const html = await brandPortalEmailHtml(
        result.html,
        DEFAULT_PORTAL_EMAIL_BRANDING,
      );
      assertEquals(html.match(/<img /g)?.length, 1);
      assert(!html.includes("<Pat>"));
      assertStringIncludes(html, 'bgcolor="#0a203e"');
      for (const part of [html, result.text]) {
        for (
          const term of [
            name,
            duration_minutes + " minutes",
            slot + " minutes",
            "DEMO",
            "1 January 2030",
            "Video",
            "A copy to keep",
            "Enjoy your flight!",
            "Pick a date",
            "(03) 5443 8395",
          ]
        ) {
          assertStringIncludes(part, term);
        }
      }
      assertStringIncludes(html, "DEMO&amp;lang=en");
      assertStringIncludes(result.text, url);
    }
  }
});
Deno.test("Unpaid link is separate from an issued gift and expired checkout invites a fresh choice", () => {
  const payment = paymentLinkMail("Alex", product, 250, url);
  assertStringIncludes(payment.text, "$250.00");
  assert(!payment.html.includes("Voucher code"));
  const expired = incompleteCheckoutMail(
    "Alex",
    "https://example.invalid/shop",
  );
  assertStringIncludes(expired.text, "https://example.invalid/shop");
  assertEquals(
    [...expired.html.matchAll(/href="(https:[^"]+)"/g)].map((match) =>
      match[1]
    ),
    ["https://example.invalid/shop"],
  );
  assertThrows(() =>
    paymentLinkMail("Pat", product, 500, "javascript:example")
  );
});
Deno.test("Changes include old and new times, actual reservation length and calendar URL", () => {
  const mail = bookingMail({
    name: "Alex",
    product,
    code: "SAMPLE",
    date: "16 January",
    arrival: "10 am",
    finish: "11:25 am",
    slotMinutes: 85,
    updated: true,
    changes: [{ label: "Time", before: "9 am", after: "10 am" }],
    bookingUrl: url,
    calendarUrl: "https://example.invalid/calendar",
  });
  for (const content of [mail.text, mail.html]) {
    for (
      const term of [
        "9 am",
        "10 am",
        "85 minutes",
        "40 minutes",
        "https://example.invalid/calendar",
      ]
    ) assertStringIncludes(content, term);
  }
});
