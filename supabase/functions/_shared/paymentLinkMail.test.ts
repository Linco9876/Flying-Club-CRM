import { assert, assertStringIncludes } from "jsr:@std/assert@1";
import { buildFlightPaymentEmail, buildTopupEmail } from "./paymentLinkMail.ts";
Deno.test("Payment links provide the right amounts even in plain text without rendering raw checkout IDs in the HTML body", () => {
  const common = {
    memberName: "Alex <Pilot>",
    checkoutUrl: "https://example.invalid/checkout?token=test&mode=card",
  };
  const flight = buildFlightPaymentEmail({
    ...common,
    flightTypeName: "Dual",
    aircraftRegistration: "24-4852",
    flightDate: "4 January",
    amount: 102.3,
  });
  const funds = buildTopupEmail({ ...common, amount: 1000 });
  for (const result of [flight, funds]) {
    assertStringIncludes(result.text, common.checkoutUrl);
    assertStringIncludes(
      result.html,
      'href="https://example.invalid/checkout?token=test&amp;mode=card"',
    );
    assertStringIncludes(result.html, "Alex &lt;Pilot&gt;");
    assert(!result.html.includes(">https://"));
  }
  assertStringIncludes(flight.html, "24-4852");
  assertStringIncludes(flight.text, "$102.30");
  assertStringIncludes(funds.text, "$1,000.00");
});
