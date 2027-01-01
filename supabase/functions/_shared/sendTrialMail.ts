import { brandPortalEmailHtml } from "./emailBranding.ts";
import type { FlightMail } from "./trialVoucherMail.ts";

export async function sendTrialMail(input: {
  to: string;
  name?: string;
  subject: string;
  content: FlightMail;
  test: boolean;
  deliveryKey?: string;
}) {
  const apiKey = Deno.env.get("BREVO_API_KEY");
  if (!apiKey) return { sent: false, error: "Email delivery is unavailable." };
  const sender = {
    email: Deno.env.get("BREVO_SENDER_EMAIL") ||
      "no-reply@bendigoflyingclub.com.au",
    name: Deno.env.get("BREVO_SENDER_NAME") || "Bendigo Flying Club",
  };
  const subject = input.subject.replace(/[\r\n]+/g, " ").trim();
  try {
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        sender,
        to: [{ email: input.to, name: input.name?.trim() || input.to }],
        replyTo: { email: "bfc@bendigoflyingclub.com.au", name: sender.name },
        subject: input.test && !subject.startsWith("[TEST]")
          ? "[TEST] " + subject
          : subject,
        htmlContent: await brandPortalEmailHtml(input.content.html),
        textContent: input.content.text,
        ...(input.deliveryKey
          ? { headers: { "idempotencyKey": input.deliveryKey } }
          : {}),
      }),
      signal: AbortSignal.timeout(12000),
    });
    if (response.ok) {
      const receipt = await response.json().catch(() => null);
      return {
        sent: true,
        error: null,
        messageId: typeof receipt?.messageId === "string"
          ? receipt.messageId
          : null,
      };
    }
    return {
      sent: false,
      error: `Email delivery failed (${response.status}).`,
    };
  } catch {
    return { sent: false, error: "Email delivery could not be confirmed." };
  }
}
