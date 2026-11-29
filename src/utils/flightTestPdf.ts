import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { normalisePdfText, wrapPdfText } from './coursePdfLayout';

export interface FlightTestPdfInput {
  title: string; candidate: string; reviewer: string; date: string; status: string;
  registration: string; flightMinutes: number; recordId: string; previousId?: string;
  comments: Array<{ title: string; text: string }>;
  items: Array<{ code: string; title: string; result: string; notes: string; carriedFromItemId?: string }>;
  signature?: string; signedAt?: string; acknowledgement?: string;
}

export async function buildFlightTestPdf(input: FlightTestPdfInput) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${input.candidate} - ${input.title}`);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(.08, .13, .2), blue = rgb(.08, .28, .52);
  let page = pdf.addPage([595, 842]);
  let y = 798;
  const line = (text: string, heading = false) => {
    const face = heading ? bold : font;
    const size = heading ? 11 : 9;
    for (const paragraph of String(text).split(/\r?\n/)) {
      for (const row of wrapPdfText(paragraph, value => face.widthOfTextAtSize(value, size), 507)) {
        if (y < 55) {
          page = pdf.addPage([595, 842]); y = 798;
          page.drawText('Bendigo Flying Club - flight test (continued)', { x: 44, y, size: 10, font: bold, color: blue }); y -= 27;
        }
        page.drawText(row, { x: 44, y, size, font: face, color: heading ? blue : ink }); y -= 14;
      }
    }
    y -= 5;
  };
  const section = (title: string, text: string) => {
    if (!text.trim()) return;
    if (y < 110) { page = pdf.addPage([595, 842]); y = 798; }
    line(title, true); line(text);
  };
  line('Bendigo Flying Club', true);
  line(input.title, true);
  line(`${input.candidate} | ${input.date} | ${input.status.replaceAll('_', ' ')}`);
  line(`Reviewer: ${input.reviewer}\nAircraft: ${input.registration || 'Not recorded'} | Flight: ${input.flightMinutes} minutes`);
  line(`Record: ${input.recordId}${input.previousId ? `\nContinued test - previous attempt: ${input.previousId}` : ''}`);
  for (const comment of input.comments) section(comment.title, comment.text);
  section('Assessment summary', `${input.items.filter(item => item.result === 'satisfactory').length}/${input.items.length} satisfactory; ${input.items.filter(item => item.carriedFromItemId).length} carried over.\nNot assessed and further-training results remain outstanding.`);
  const labels: Record<string, string> = { satisfactory: 'Satisfactory', not_assessed: 'Not assessed', further_training: 'Further training required', not_applicable: 'Not applicable' };
  for (const item of input.items) {
    section(`${item.code} - ${item.title}`, `Result: ${labels[item.result] || item.result}${item.carriedFromItemId ? '\nCarried over - previously satisfactory' : '\nAssessed on this attempt: ' + (item.result === 'not_assessed' ? 'Not yet assessed' : 'Yes')}\n${item.notes ? `Comments: ${item.notes}` : 'No item comments recorded.'}`);
  }
  section('Sign-off', `Reviewer: ${input.signature || 'Not signed'}${input.signedAt ? ` | ${input.signedAt}` : ''}\nCandidate acknowledgement: ${input.acknowledgement || 'Not yet acknowledged'}`);
  for (const [index, sheet] of pdf.getPages().entries()) {
    sheet.drawText(normalisePdfText(`${input.candidate} | Page ${index + 1} of ${pdf.getPageCount()}`), { x: 44, y: 28, size: 8, font, color: ink });
  }
  return pdf.save();
}
