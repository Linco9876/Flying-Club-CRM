import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@6.2.18";
import { createClient } from "npm:@supabase/supabase-js@2";
import { brandPortalEmailHtml } from "../_shared/emailBranding.ts";

const githubIssuer = "https://token.actions.githubusercontent.com";
const githubKeys = createRemoteJWKSet(new URL(`${githubIssuer}/.well-known/jwks`));
const reminderAudience = "https://kcfjnpngnouyvcuvfleu.supabase.co/functions/v1/send-overdue-training-record-alerts";
const reminderWorkflow = "Linco9876/Flying-Club-CRM/.github/workflows/send-overdue-training-record-alerts.yml@refs/heads/main";

const authorizedMode = async (token: string | null) => {
  if (!token) return null;

  try {
    const { payload } = await jwtVerify(token, githubKeys, {
      issuer: githubIssuer,
      audience: reminderAudience,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "iat"],
      maxTokenAge: "10 minutes",
    });
    if (
      payload.repository_id !== "1053195365" ||
      payload.repository_owner_id !== "51369230" ||
      payload.workflow_ref !== reminderWorkflow ||
      payload.ref !== "refs/heads/main"
    ) return null;

    if (payload.event_name === "schedule") return "send";
    if (payload.event_name === "workflow_dispatch") return "check";
  } catch {
    return null;
  }
  return null;
};

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

const escapeHtml = (value: unknown) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

const sendBrevoEmail = async ({
  apiKey,
  to,
  toName,
  subject,
  html,
}: {
  apiKey: string;
  to: string;
  toName?: string;
  subject: string;
  html: string;
}) => {
  const senderEmail = Deno.env.get("BREVO_SENDER_EMAIL") || "no-reply@bendigoflyingclub.com.au";
  const senderName = Deno.env.get("BREVO_SENDER_NAME") || "Bendigo Flying Club";

  const response = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "api-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      sender: { email: senderEmail, name: senderName },
      to: [{ email: to, name: toName || to }],
      subject,
      htmlContent: await brandPortalEmailHtml(html),
    }),
  });

  return response.status;
};

const formatSydneyDate = (value: string) =>
  new Intl.DateTimeFormat("en-AU", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Australia/Sydney",
  }).format(new Date(value));

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const mode = await authorizedMode(req.headers.get("x-reminder-job-token"));
  if (!mode) return json({ error: "Unauthorized" }, 401);

  const body = await req.json().catch(() => null);
  if (body?.mode !== mode) return json({ error: "Unexpected mode for this run" }, 400);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const apiKey = Deno.env.get("BREVO_API_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ error: "Missing Supabase service configuration" }, 500);
  }
  if (!apiKey) return json({ error: "Reminder email is not configured" }, 503);

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const reminderCutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  const { data: logs, error: logsError } = await admin
    .from("pending_flight_training_reminders")
    .select("id, student_id, instructor_id, aircraft_id, start_time, training_record_overdue_email_sent_at")
    .lt("start_time", cutoff)
    .or(`training_record_overdue_email_sent_at.is.null,training_record_overdue_email_sent_at.lt.${reminderCutoff}`)
    .order("start_time", { ascending: true })
    .limit(1000);

  if (logsError) return json({ error: logsError.message }, 500);
  if (!logs?.length) {
    return json({ mode, sent: 0, failed: 0, logs: 0, recipients: 0, missingEmail: 0 });
  }

  const instructorIds = [...new Set(logs.map((log) => log.instructor_id))];
  const { data: instructors, error: instructorsError } = await admin
    .from("users")
    .select("id, name, email")
    .in("id", instructorIds);
  if (instructorsError) return json({ error: instructorsError.message }, 500);

  const instructorsById = new Map(instructors.map((instructor) => [instructor.id, instructor]));
  const recipients = instructorIds.filter((id) => instructorsById.get(id)?.email?.trim()).length;
  const missingEmail = instructorIds.length - recipients;
  if (mode === "check") {
    return json({ mode, sent: 0, failed: 0, logs: logs.length, recipients, missingEmail });
  }

  const studentIds = [...new Set(logs.map((log: any) => log.student_id).filter(Boolean))];
  const aircraftIds = [...new Set(logs.map((log: any) => log.aircraft_id).filter(Boolean))];

  const [
    { data: students, error: studentsError },
    { data: aircraft, error: aircraftError },
  ] = await Promise.all([
    studentIds.length
      ? admin.from("users").select("id, name").in("id", studentIds)
      : Promise.resolve({ data: [], error: null }),
    aircraftIds.length
      ? admin.from("aircraft").select("id, registration").in("id", aircraftIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (studentsError) return json({ error: studentsError.message }, 500);
  if (aircraftError) return json({ error: aircraftError.message }, 500);

  const studentsById = new Map((students || []).map((student: any) => [student.id, student]));
  const aircraftById = new Map((aircraft || []).map((item: any) => [item.id, item]));
  const portalUrl = (Deno.env.get("PUBLIC_SITE_URL") || "https://portal.bendigoflyingclub.com.au").replace(/\/$/, "");
  let sent = 0;
  let failed = 0;

  for (const instructorId of instructorIds) {
    const instructor = instructorsById.get(instructorId);
    const instructorLogs = logs.filter((log: any) => log.instructor_id === instructorId);
    const firstOutstandingLog = instructorLogs[0];
    if (firstOutstandingLog) {
      const { data: activeNotification, error: notificationLookupError } = await admin
        .from("notifications")
        .select("id")
        .eq("user_id", instructorId)
        .eq("type", "outstanding_record")
        .eq("is_read", false)
        .limit(1)
        .maybeSingle();

      if (notificationLookupError) {
        console.error("Failed to check outstanding record notification", instructorId, notificationLookupError);
      } else if (!activeNotification) {
        const route = `/training/outstanding-records?outstandingFlightLogId=${encodeURIComponent(firstOutstandingLog.id)}`;
        const { error: notificationError } = await admin.from("notifications").insert({
          user_id: instructorId,
          type: "outstanding_record",
          title: "Outstanding training records",
          message: `You have ${instructorLogs.length} training ${instructorLogs.length === 1 ? "record" : "records"} waiting to be submitted.`,
          is_read: false,
          metadata: {
            notification_kind: "outstanding_record",
            outstanding_flight_log_id: firstOutstandingLog.id,
            route,
          },
        });
        if (notificationError) {
          console.error("Failed to create outstanding record notification", instructorId, notificationError);
        }
      }
    }

    if (!instructor?.email?.trim()) continue;
    const rows = instructorLogs.slice(0, 12).map((log: any) => `
      <tr>
        <td style="padding:10px 8px;border-bottom:1px solid #e2e8f0;">${escapeHtml(formatSydneyDate(log.start_time))}</td>
        <td style="padding:10px 8px;border-bottom:1px solid #e2e8f0;">${escapeHtml(studentsById.get(log.student_id)?.name || "Student")}</td>
        <td style="padding:10px 8px;border-bottom:1px solid #e2e8f0;">${escapeHtml(aircraftById.get(log.aircraft_id)?.registration || "")}</td>
      </tr>
    `).join("");

    const html = `<!doctype html>
<html lang="en-AU">
  <head><meta name="viewport" content="width=device-width,initial-scale=1"><style>@media only screen and (max-width:480px){.records-pad{padding:16px 12px!important}.records-table{font-size:13px!important}.records-table td,.records-table th{padding:8px 4px!important}}</style></head>
  <body style="margin:0;background:#eef4fb;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#eef4fb;padding:28px 12px;">
      <tr><td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;background:#ffffff;border-radius:20px;overflow:hidden;box-shadow:0 16px 40px rgba(15,23,42,.14);">
          <tr><td style="background:#0b1f44;color:#ffffff;padding:28px;">
            <p style="margin:0 0 8px;font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:#bfdbfe;font-weight:700;">Bendigo Flying Club</p>
            <h1 style="margin:0;font-size:26px;line-height:1.2;">Outstanding training records</h1>
          </td></tr>
          <tr><td class="records-pad" style="padding:26px 28px;">
            <p style="margin:0 0 14px;line-height:1.6;">Hi ${escapeHtml(instructor.name || "there")},</p>
            <p style="margin:0 0 18px;line-height:1.6;">You have ${instructorLogs.length} training ${instructorLogs.length === 1 ? "record" : "records"} older than 7 days waiting to be submitted.</p>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" class="records-table" style="table-layout:fixed;overflow-wrap:anywhere;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;">
              <tr style="background:#f8fafc;">
                <th align="left" style="padding:10px 8px;border-bottom:1px solid #e2e8f0;">Flight</th>
                <th align="left" style="padding:10px 8px;border-bottom:1px solid #e2e8f0;">Student</th>
                <th align="left" style="padding:10px 8px;border-bottom:1px solid #e2e8f0;">Aircraft</th>
              </tr>
              ${rows}
            </table>
            ${instructorLogs.length > 12 ? `<p style="margin:12px 0 0;color:#64748b;font-size:13px;">Plus ${instructorLogs.length - 12} more.</p>` : ""}
            <p style="margin:24px 0 0;">
              <a href="${portalUrl}/training/outstanding-records" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;font-weight:700;border-radius:12px;padding:12px 18px;">Open outstanding records</a>
            </p>
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`;

    let emailStatus: number;
    try {
      emailStatus = await sendBrevoEmail({
        apiKey,
        to: instructor.email.trim(),
        toName: instructor.name,
        subject: "Outstanding Bendigo Flying Club training records",
        html,
      });
    } catch {
      failed += 1;
      console.error("Overdue training record email request failed");
      continue;
    }
    if (emailStatus < 200 || emailStatus >= 300) {
      failed += 1;
      console.error("Overdue training record email rejected", { status: emailStatus });
      continue;
    }

    sent += 1;
    const { error: stampError } = await admin
      .from("flight_logs")
      .update({ training_record_overdue_email_sent_at: new Date().toISOString() })
      .in("id", instructorLogs.map((log) => log.id));
    if (stampError) {
      failed += 1;
      console.error("Could not save overdue training record reminder timestamps", { code: stampError.code });
    }
  }

  return json({ mode, sent, failed, logs: logs.length, recipients, missingEmail });
});
