import { brandPortalEmailHtml, type PortalEmailBranding } from "./emailBranding.ts";
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c] || c));

export async function buildMemberWelcomeEmail({name, welcomeUrl, test = false, brandingOverride}: {
  name: string; welcomeUrl: string; test?: boolean; brandingOverride?: Partial<PortalEmailBranding>;
}) {
  const url = new URL(welcomeUrl);
  if (url.protocol !== "https:") throw new Error("Welcome email requires an HTTPS link");
  const link = escapeHtml(url.toString());
  const subject = `${test ? "TEST — " : ""}Welcome to your Bendigo Flying Club portal`;
  const steps = [
    ["Confirm your account email", "Enter the email address the club already has for you, then sign in or choose <strong>Set up or reset my password</strong>."],
    ["Check your details", "Confirm what’s already on file and fill in anything missing."],
    ["Tell us your plans", "Choose training, aircraft hire, reviews or club-only use. We’ll show the questions relevant to you."],
  ].map(([title, detail], index) => `<tr><td width="36" valign="top" style="width:36px;padding:0 12px 20px 0"><div style="width:30px;height:30px;line-height:30px;border-radius:15px;background:#eaf2ff;color:#1769e0;text-align:center;font-size:14px;font-weight:700">${index+1}</div></td><td valign="top" style="padding:0 0 20px"><p style="margin:0 0 4px;font-size:16px;line-height:1.5;font-weight:700;color:#0b2347">${title}</p><p style="margin:0;font-size:14px;line-height:1.65;color:#52647a">${detail}</p></td></tr>`).join("");
  const htmlContent = await brandPortalEmailHtml(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting"><title>${escapeHtml(subject)}</title>
<style>@media only screen and (max-width:620px){.email-shell{padding:12px 8px!important}.brand-header{padding:18px!important}.content-pad{padding:28px 22px!important}.welcome-title{font-size:28px!important}}</style></head>
<body style="margin:0;padding:0;background:#eef3f8;font-family:Arial,Helvetica,sans-serif;color:#0b2347;-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">Your existing account, a few quick checks, and you’re ready to go.</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse;background:#eef3f8"><tr><td class="email-shell" align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;max-width:640px;background:#ffffff;border:1px solid #d5e0ec;border-radius:20px;overflow:hidden;border-collapse:separate">
<tr><td class="brand-header" style="padding:22px 28px;background:#082a50;color:#ffffff"><table data-bfc-email-branding-slot="true" role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td></td></tr></table></td></tr>
<tr><td class="content-pad" style="padding:36px 40px">
<p style="margin:0 0 10px;color:#1769e0;font-size:12px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase">Your member portal</p>
<h1 class="welcome-title" style="margin:0 0 24px;font-size:32px;line-height:1.2;font-weight:700;letter-spacing:-.4px;color:#0b2347">Let’s get you ready</h1>
<p style="margin:0 0 12px;font-size:16px;line-height:1.65">Hi ${escapeHtml(name.trim() || "there")},</p>
<p style="margin:0 0 28px;font-size:15px;line-height:1.75;color:#52647a">Your Bendigo Flying Club portal account is ready to review. Take a moment to check your details and let us know how you’d like to use it.</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse">${steps}</table>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:separate"><tr><td align="center" bgcolor="#1769e0" style="background:#1769e0;border-radius:10px"><a href="${link}" target="_blank" style="display:block;padding:17px 20px;color:#ffffff;font-size:16px;line-height:1.3;font-weight:700;text-decoration:none;text-align:center;border-radius:10px">Review my portal setup</a></td></tr></table>
<p style="margin:14px 0 24px;text-align:center;font-size:12px;line-height:1.65;color:#64748b">You already have an account. Please do not create another one.</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;background:#f4f8fc;border-radius:12px"><tr><td style="padding:18px 20px"><p style="margin:0 0 5px;font-size:14px;line-height:1.5;font-weight:700;color:#0b2347">Already set up?</p><p style="margin:0;font-size:13px;line-height:1.7;color:#52647a">If your contact details are complete, we’ll let you know and you can continue to login. You can still choose to review your details and plans.</p></td></tr></table>
<p style="margin:24px 0 0;font-size:13px;line-height:1.7;color:#52647a">Need to finish later? Select <strong>Save and continue</strong> or <strong>Save for later</strong> to keep your progress.</p>
</td></tr>
<tr><td style="padding:22px 28px;background:#f8fafc;border-top:1px solid #e4eaf1;text-align:center"><p style="margin:0 0 10px;font-size:13px;line-height:1.7;color:#52647a">Need a hand? <a href="mailto:bfc@bendigoflyingclub.com.au" style="color:#1769e0;text-decoration:underline">Contact the club</a></p><p style="margin:0;font-size:11px;line-height:1.7;color:#64748b">Button not working? <a href="${link}" style="color:#1769e0;text-decoration:underline;word-break:break-all">Open welcome setup</a></p>${test ? '<p style="margin:16px 0 0;font-size:11px;line-height:1.65;color:#64748b">TEST PREVIEW · Sent only to you. This opens the live portal; saved changes update your account.</p>' : ''}</td></tr>
</table></td></tr></table></body></html>`, brandingOverride);
  const textContent = `Hi ${name.trim() || "there"},\n\nYour Bendigo Flying Club portal account is ready to review.\n\n1. Enter the email the club already has for you, then sign in or choose Set up or reset my password.\n2. Confirm your details and fill in anything missing.\n3. Choose your plans so we can show the questions relevant to you.\n\nReview my portal setup: ${url}\n\nIf your contact details are complete, you can continue to login. You already have an account. Please do not create another one. Select Save and continue or Save for later to keep your progress.\n\nIf your email has changed or you are unsure which address is on file, contact bfc@bendigoflyingclub.com.au so we can keep your existing membership and records together.${test ? "\n\nTEST PREVIEW: this is the live portal; saved changes update your account." : ""}`;
  return {subject, htmlContent, textContent};
}
