const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function safetyReportOrganisationEmail(report: Record<string, any>, reporter: string, aircraft: string, timezone: string, portal: string) {
  const date = (value: string) => value ? new Date(value).toLocaleString('en-AU', {timeZone: timezone}) : 'Not recorded';
  const fields = [
    ['Reference', `SR-${String(report.id).slice(0,8).toUpperCase()}`],
    ['Title', report.title], ['Type', report.report_type], ['Severity', report.severity],
    ['Reported by', reporter], ['Submitted', date(report.created_at)],
    ['Occurrence', date(report.occurrence_at)], ['Aircraft', aircraft || 'Not recorded'],
    ['Location', report.location], ['Phase of flight', report.phase_of_flight],
    ['Description', report.description], ['Immediate actions', report.immediate_actions],
    ['Corrective action', report.corrective_action], ['Witnesses', report.witnesses],
    ['Injury reported', report.injury_reported ? 'Yes' : 'No'],
    ['Damage reported', report.damage_reported ? 'Yes' : 'No'],
    ['Reportable to authority', report.reportable_to_authority ? 'Yes' : 'No'],
    ['Assigned to', report.assigned_to], ['Status', report.status],
  ];
  const link = `${portal.replace(/\/$/,'')}/safety`;
  return {
    subject: `New safety report — SR-${String(report.id).slice(0,8).toUpperCase()}`,
    text: 'Confidential organisation safety report\n\n' + fields.map(([k,v])=>`${k}: ${v || 'Not recorded'}`).join('\n\n') + `\n\nView in portal: ${link}`,
    html: '<h1>New safety report</h1><p>Confidential — for authorised staff. Reporter identity must not be shared with involved members.</p>' + fields.map(([k,v])=>`<p><strong>${escape(k)}</strong><br><span style="white-space:pre-wrap">${escape(v || 'Not recorded')}</span></p>`).join('') + `<p><a href="${escape(link)}">View safety reports in the portal</a></p>`,
  };
}
