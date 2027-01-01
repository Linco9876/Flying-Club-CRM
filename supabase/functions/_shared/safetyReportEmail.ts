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
    html: '<div style="max-width:600px;margin:0 auto;font-family:Arial,Helvetica,sans-serif;color:#102745;line-height:1.5;overflow-wrap:anywhere"><h1 style="margin:0;padding:22px;background-color:#0a203e;color:#fff;border-bottom:4px solid #f6c544;font-size:26px">New safety report</h1><p style="margin:0;padding:16px 22px;background-color:#fff1c8;color:#603500">Confidential — for authorised staff. Reporter identity must not be shared with involved members.</p>' + fields.map(([k,v])=>`<p style="margin:0;padding:10px 22px;border-bottom:1px solid #d6e1ee"><strong style="font-size:14px;color:#425877">${escape(k)}</strong><br><span style="white-space:pre-wrap">${escape(v || 'Not recorded')}</span></p>`).join('') + `<p style="margin:20px"><a href="${escape(link)}" style="display:inline-block;background-color:#154ac2;color:#fff;padding:12px 16px;border-radius:8px;font-weight:bold;text-decoration:none">View safety reports in the portal</a></p></div>`,
  };
}
