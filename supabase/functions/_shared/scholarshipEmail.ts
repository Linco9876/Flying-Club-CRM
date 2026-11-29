export type ScholarshipEmail = {
  year?: number; name: string; email: string; kind: 'confirmed' | 'rescheduled' | 'cancelled';
  start_time: string; contact_email: string; arrival_information: string;
};
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export function buildScholarshipEmail(data: ScholarshipEmail) {
  const start = new Date(data.start_time);
  const flight = new Date(start.getTime() + 45 * 60_000);
  const end = new Date(start.getTime() + 105 * 60_000);
  const date = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Sydney', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(start);
  const time = (d: Date) => new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Sydney', hour: 'numeric', minute: '2-digit' }).format(d);
  const subject = `Bendigo Flying Club Scholarship${data.year ? ' ' + data.year : ''} — interview ${data.kind}`;
  const lines = [`Hi ${data.name},`, `Your Bendigo Flying Club Scholarship interview is ${data.kind}.`, date,
    `Ground interview: ${time(start)} – ${time(flight)} (45 minutes)`,
    `Flight: ${time(flight)} – ${time(end)} (1 hour)`, 'All times are Bendigo local time (Australia/Sydney).',
    ...(data.kind === 'cancelled' ? ['Both the ground session and flight have been cancelled.'] : [data.arrival_information]),
    `To cancel or reschedule, email ${data.contact_email}.`, ...(data.year ? [`Scholarship round: https://portal.bendigoflyingclub.com.au/scholarship?year=${data.year}`] : [])];
  return { subject, text: lines.join('\n\n'), html: `<html><body><h1>Bendigo Flying Club Scholarship</h1>${lines.map(line => `<p>${escapeHtml(line)}</p>`).join('')}<p><a href="mailto:${escapeHtml(data.contact_email)}">Contact the club</a></p></body></html>` };
}
