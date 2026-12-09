import {
  brandPortalEmailHtml,
  DEFAULT_PORTAL_EMAIL_BRANDING,
} from "./emailBranding.ts";

export const getEmailChangeRedirect = () => {
  const origin = Deno.env.get("PORTAL_ORIGIN") ||
    DEFAULT_PORTAL_EMAIL_BRANDING.portalUrl;
  return new URL("/reset-password", origin).toString();
};

export const buildEmailChangeConfirmationLink = (
  actionLink: string,
  redirectTo: string,
) => {
  const portal = new URL("/accept-invitation", redirectTo);
  portal.hash = new URLSearchParams({
    mode: "email-change",
    setup: actionLink,
  }).toString();
  return portal.toString();
};

export const sendEmailChangeVerification = async ({
  email,
  actionLink,
  redirectTo,
}: {
  email: string;
  actionLink: string;
  redirectTo: string;
}) => {
  const apiKey = Deno.env.get("BREVO_API_KEY");
  if (!apiKey) return false;

  const link = buildEmailChangeConfirmationLink(actionLink, redirectTo);
  const safeLink = link.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  const subject = "Verify your new Bendigo Flying Club portal email";
  const introduction =
    "A club administrator requested a change to the email address you use to sign in. Confirm this address to complete the change.";
  const unexpected =
    "If you weren’t expecting this change, leave the link unopened and contact Bendigo Flying Club.";

  try {
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      signal: AbortSignal.timeout(15_000),
      headers: { "api-key": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        sender: {
          email: Deno.env.get("BREVO_SENDER_EMAIL") ||
            "no-reply@bendigoflyingclub.com.au",
          name: "Bendigo Flying Club",
        },
        to: [{ email }],
        subject,
        textContent: `${introduction}\n\n${link}\n\n${unexpected}`,
        htmlContent: await brandPortalEmailHtml(`<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#eef3f8;font-family:Arial,sans-serif;color:#172033;">
    <main style="max-width:560px;margin:0 auto;padding:28px;background:#fff;border-radius:16px;">
      <h1 style="font-size:26px;">Verify your new portal email</h1>
      <p style="line-height:1.6;">${introduction}</p>
      <p style="margin:24px 0;">
        <a href="${safeLink}" style="display:inline-block;padding:14px 20px;background:#1d4ed8;color:#fff;text-decoration:none;border-radius:8px;font-weight:700;">Confirm my email address</a>
      </p>
      <p style="font-size:14px;line-height:1.6;">The next page asks you to confirm before the one-time link is used.</p>
      <p style="font-size:14px;line-height:1.6;">${unexpected}</p>
    </main>
  </body>
</html>`),
        tags: ["portal-email-change"],
      }),
    });
    if (!response.ok) {
      console.warn(
        "Email change verification delivery rejected",
        response.status,
      );
    }
    return response.ok;
  } catch {
    console.warn("Email change verification delivery could not be confirmed");
    return false;
  }
};
