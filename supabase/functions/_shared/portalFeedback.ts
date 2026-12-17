export const PORTAL_FEEDBACK_MAX_SCREENSHOT_BYTES = 4 * 1024 * 1024;
export const PORTAL_FEEDBACK_MAX_COMMENT_LENGTH = 4000;

export type PortalFeedbackCategory = 'bug' | 'improvement' | 'other';

export interface ValidatedPortalFeedback {
  submissionId: string;
  category: PortalFeedbackCategory;
  comment: string;
  screenshotContent: string;
  screenshotMimeType: 'image/jpeg' | 'image/png';
  screenshotExtension: 'jpg' | 'png';
  screenshotBytes: number;
  screenshotWidth: number;
  screenshotHeight: number;
  displaySurface: string;
  pageUrl: string;
  route: string;
  viewportWidth: number | null;
  viewportHeight: number | null;
  userAgent: string;
  submittedAt: string | null;
}

const clean = (value: unknown, maximum = Number.POSITIVE_INFINITY) =>
  String(value ?? '').trim().slice(0, maximum);

const escapeHtml = (value: unknown) =>
  String(value ?? '').replace(/[&<>'"]/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;',
  }[character] || character));

const asPositiveInteger = (value: unknown, maximum: number) => {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0 || number > maximum) return null;
  return number;
};

const isUuid = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

const validatePageUrl = (value: unknown) => {
  const pageUrl = clean(value, 2000);
  try {
    const parsed = new URL(pageUrl);
    return parsed.protocol === 'https:' && parsed.hostname === 'portal.bendigoflyingclub.com.au'
      ? parsed.toString()
      : '';
  } catch {
    return '';
  }
};

export const validatePortalFeedbackPayload = (
  value: unknown,
): { ok: true; value: ValidatedPortalFeedback } | { ok: false; error: string } => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, error: 'Feedback details are required.' };
  }
  const body = value as Record<string, unknown>;
  const submissionId = clean(body.submissionId, 64);
  if (!isUuid(submissionId)) return { ok: false, error: 'The feedback submission ID is invalid.' };

  const category = clean(body.category, 30) as PortalFeedbackCategory;
  if (!['bug', 'improvement', 'other'].includes(category)) {
    return { ok: false, error: 'Choose Bug, Improvement or Other.' };
  }

  const comment = clean(body.comment, PORTAL_FEEDBACK_MAX_COMMENT_LENGTH + 1);
  if (comment.length < 5) return { ok: false, error: 'Add at least 5 characters to the feedback comment.' };
  if (comment.length > PORTAL_FEEDBACK_MAX_COMMENT_LENGTH) {
    return { ok: false, error: `Keep the feedback comment under ${PORTAL_FEEDBACK_MAX_COMMENT_LENGTH} characters.` };
  }

  const dataUrl = clean(body.screenshotDataUrl, Math.ceil(PORTAL_FEEDBACK_MAX_SCREENSHOT_BYTES * 4 / 3) + 256);
  const screenshotMatch = /^data:image\/(jpeg|png);base64,([a-z0-9+/=\r\n]+)$/i.exec(dataUrl);
  if (!screenshotMatch) return { ok: false, error: 'Attach a valid JPEG or PNG screenshot.' };
  const screenshotContent = screenshotMatch[2].replace(/\s/g, '');
  let decodedScreenshot = '';
  try {
    decodedScreenshot = atob(screenshotContent);
  } catch {
    return { ok: false, error: 'The attached screenshot encoding is invalid.' };
  }
  const screenshotBytes = decodedScreenshot.length;
  if (screenshotBytes < 256) return { ok: false, error: 'The attached screenshot is empty or incomplete.' };
  if (screenshotBytes > PORTAL_FEEDBACK_MAX_SCREENSHOT_BYTES) {
    return { ok: false, error: 'The screenshot is over the 4 MB limit. Crop it and try again.' };
  }
  const declaredImageType = screenshotMatch[1].toLowerCase();
  const hasJpegSignature = decodedScreenshot.charCodeAt(0) === 0xff
    && decodedScreenshot.charCodeAt(1) === 0xd8
    && decodedScreenshot.charCodeAt(2) === 0xff;
  const hasPngSignature = decodedScreenshot.slice(0, 8) === '\x89PNG\r\n\x1a\n';
  if ((declaredImageType === 'jpeg' && !hasJpegSignature) || (declaredImageType === 'png' && !hasPngSignature)) {
    return { ok: false, error: 'The attachment does not match its declared screenshot type.' };
  }

  const screenshotWidth = asPositiveInteger(body.screenshotWidth, 12000);
  const screenshotHeight = asPositiveInteger(body.screenshotHeight, 12000);
  if (!screenshotWidth || !screenshotHeight) return { ok: false, error: 'The screenshot dimensions are invalid.' };

  const pageUrl = validatePageUrl(body.pageUrl);
  if (!pageUrl) return { ok: false, error: 'The portal page address is invalid.' };
  const route = clean(body.route, 1000) || new URL(pageUrl).pathname;
  const submittedAtValue = clean(body.submittedAt, 60);
  const submittedAt = submittedAtValue && !Number.isNaN(Date.parse(submittedAtValue))
    ? new Date(submittedAtValue).toISOString()
    : null;

  return {
    ok: true,
    value: {
      submissionId,
      category,
      comment,
      screenshotContent,
      screenshotMimeType: declaredImageType === 'png' ? 'image/png' : 'image/jpeg',
      screenshotExtension: declaredImageType === 'png' ? 'png' : 'jpg',
      screenshotBytes,
      screenshotWidth,
      screenshotHeight,
      displaySurface: clean(body.displaySurface, 40) || 'unknown',
      pageUrl,
      route,
      viewportWidth: asPositiveInteger(body.viewportWidth, 12000),
      viewportHeight: asPositiveInteger(body.viewportHeight, 12000),
      userAgent: clean(body.userAgent, 1000) || 'Unknown browser',
      submittedAt,
    },
  };
};

const categoryLabel = (category: PortalFeedbackCategory) => ({
  bug: 'Bug report',
  improvement: 'Improvement idea',
  other: 'Portal feedback',
}[category]);

const formatSydneyTime = (value: Date) => new Intl.DateTimeFormat('en-AU', {
  timeZone: 'Australia/Sydney',
  dateStyle: 'full',
  timeStyle: 'short',
}).format(value);

export const buildPortalFeedbackEmail = ({
  feedback,
  reporterName,
  reporterEmail,
  receivedAt = new Date(),
}: {
  feedback: ValidatedPortalFeedback;
  reporterName: string;
  reporterEmail: string;
  receivedAt?: Date;
}) => {
  const label = categoryLabel(feedback.category);
  const routeLabel = clean(feedback.route, 100) || '/';
  const subjectRoute = routeLabel.length > 54 ? `${routeLabel.slice(0, 51)}...` : routeLabel;
  const subject = `[BFC Portal] ${label} — ${subjectRoute}`.replace(/[\r\n]+/g, ' ');
  const viewport = feedback.viewportWidth && feedback.viewportHeight
    ? `${feedback.viewportWidth} × ${feedback.viewportHeight}`
    : 'Not available';
  const attachmentSize = feedback.screenshotBytes < 1024 * 1024
    ? `${Math.max(1, Math.round(feedback.screenshotBytes / 1024))} KB`
    : `${(feedback.screenshotBytes / (1024 * 1024)).toFixed(1)} MB`;
  const submitted = formatSydneyTime(receivedAt);
  const reporter = reporterName ? `${reporterName} <${reporterEmail}>` : reporterEmail;
  const screenshot = `${feedback.screenshotWidth} × ${feedback.screenshotHeight} · ${attachmentSize} · ${feedback.displaySurface}`;
  const details = [
    ['Reporter', reporter],
    ['Page', routeLabel],
    ['Screenshot', screenshot],
    ['Viewport', viewport],
    ['Browser', feedback.userAgent],
  ];

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#edf2f7;color:#172b42;font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#edf2f7" style="width:100%;background-color:#edf2f7;border-collapse:collapse;">
    <tr><td align="center" style="padding:24px 12px;">
      <!--[if mso]><table role="presentation" width="600" cellspacing="0" cellpadding="0"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="width:100%;max-width:600px;background-color:#ffffff;border:1px solid #d8e2ee;border-collapse:separate;">
        <tr><td bgcolor="#153450" style="background-color:#153450;padding:16px 22px;">
          <table data-bfc-email-branding-slot="true" role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td style="color:#ffffff;">Bendigo Flying Club</td></tr></table>
        </td></tr>
        <tr><td bgcolor="#ffffff" style="background-color:#ffffff;padding:24px 22px 16px;font-family:Arial,Helvetica,sans-serif;">
          <h1 style="margin:0 0 8px;color:#172b42;font-size:28px;line-height:34px;">${escapeHtml(label)}</h1>
          <p style="margin:0;color:#40566e;font-size:14px;line-height:21px;">
            ${escapeHtml(reporterName || reporterEmail)} · ${escapeHtml(submitted)} Bendigo time
          </p>
        </td></tr>
        <tr><td style="padding:0 22px 20px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f2f6fb" style="width:100%;background-color:#f2f6fb;border-left:4px solid #20588b;border-collapse:separate;">
            <tr><td style="padding:16px;color:#172b42;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;overflow-wrap:break-word;">${escapeHtml(feedback.comment).replace(/\r\n|\r|\n/g, '<br>')}</td></tr>
          </table>
        </td></tr>
        <tr><td style="padding:0 22px 24px;">
          <table role="presentation" cellspacing="0" cellpadding="0" style="border-collapse:separate;">
            <tr><td bgcolor="#164b7a" style="background-color:#164b7a;border-radius:6px;mso-padding-alt:12px 18px;">
              <a href="${escapeHtml(feedback.pageUrl)}" style="display:inline-block;padding:12px 18px;mso-padding-alt:0;color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:20px;font-weight:bold;text-decoration:none;">Open portal page</a>
            </td></tr>
          </table>
        </td></tr>
        <tr><td style="padding:0 22px 20px;">
          <h2 style="margin:0 0 8px;color:#172b42;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:22px;">Report details</h2>
          <table width="100%" cellspacing="0" cellpadding="0" aria-label="Report details" style="width:100%;border-collapse:collapse;table-layout:fixed;font-family:Arial,Helvetica,sans-serif;color:#172b42;">
            ${details.map(([key, value]) => `<tr>
              <th scope="row" align="left" valign="top" width="94" style="padding:9px 8px 9px 0;border-top:1px solid #dce5ef;color:#40566e;font-size:13px;line-height:19px;">${key}</th>
              <td valign="top" style="padding:9px 0;border-top:1px solid #dce5ef;font-size:13px;line-height:19px;overflow-wrap:anywhere;word-wrap:break-word;">${escapeHtml(value)}</td>
            </tr>`).join('')}
          </table>
        </td></tr>
        <tr><td bgcolor="#f2f6fb" style="background-color:#f2f6fb;padding:14px 22px;color:#40566e;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;">
          The marked-up screenshot is attached.<br>Submission reference ${escapeHtml(feedback.submissionId)}
        </td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td></tr>
  </table>
</body>
</html>`;

  const text = [
    label,
    `${reporter} · ${submitted} Bendigo time`,
    '',
    feedback.comment,
    '',
    `Open portal page ${feedback.pageUrl}`,
    `Screenshot ${screenshot}`,
    `Viewport ${viewport}`,
    `Browser ${feedback.userAgent}`,
    '',
    'The marked-up screenshot is attached.',
    `Submission reference ${feedback.submissionId}`,
  ].join('\n');

  return { subject, html, text };
};
