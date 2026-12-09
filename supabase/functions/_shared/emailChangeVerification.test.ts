import { assertEquals, assertStringIncludes } from "jsr:@std/assert";
import {
  buildEmailChangeConfirmationLink,
  sendEmailChangeVerification,
} from "./emailChangeVerification.ts";

const redirectTo = "https://portal.example/reset-password";
const email = "new-address@example.com";
const actionLink =
  "https://example.supabase.co/auth/v1/verify?token=fixture&type=email_change&redirect_to=" +
  encodeURIComponent(redirectTo);

Deno.test("wraps the verification action behind the portal confirmation button", () => {
  const url = new URL(buildEmailChangeConfirmationLink(actionLink, redirectTo));
  assertEquals(url.origin, "https://portal.example");
  assertEquals(url.pathname, "/accept-invitation");
  assertEquals(url.search, "");
  const fragment = new URLSearchParams(url.hash.slice(1));
  assertEquals(fragment.get("mode"), "email-change");
  assertEquals(fragment.get("setup"), actionLink);
});

Deno.test("sends only to the new email and reports an unconfirmed delivery", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = Deno.env.get("BREVO_API_KEY");
  let accepted = true;
  let requests = 0;
  Deno.env.set("BREVO_API_KEY", "fixture");
  globalThis.fetch = async (input, init) => {
    if (input !== "https://api.brevo.com/v3/smtp/email") {
      return new Response("[]", { status: 200 });
    }
    requests += 1;
    const body = JSON.parse(init?.body as string);
    assertEquals(body.to, [{ email }]);
    assertEquals(body.cc, undefined);
    assertEquals(body.bcc, undefined);
    assertStringIncludes(
      body.textContent,
      buildEmailChangeConfirmationLink(actionLink, redirectTo),
    );
    assertStringIncludes(body.htmlContent, "Confirm my email address");
    assertStringIncludes(body.htmlContent, 'data-bfc-email-logo="true"');
    return new Response(null, { status: accepted ? 201 : 503 });
  };

  try {
    const args = { email, actionLink, redirectTo };
    assertEquals(await sendEmailChangeVerification(args), true);
    accepted = false;
    assertEquals(await sendEmailChangeVerification(args), false);
    Deno.env.delete("BREVO_API_KEY");
    assertEquals(await sendEmailChangeVerification(args), false);
    assertEquals(requests, 2);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) Deno.env.delete("BREVO_API_KEY");
    else Deno.env.set("BREVO_API_KEY", originalKey);
  }
});
