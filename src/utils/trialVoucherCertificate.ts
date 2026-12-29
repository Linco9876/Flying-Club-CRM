import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, PDFName, PDFString, rgb, type PDFFont } from 'pdf-lib';
import QRCode from 'qrcode';
import { trialVoucherSlotMinutes, voucherExpiryLabel } from '../../supabase/functions/_shared/trialVoucherTerms.ts';

type Certificate = {
  code: string;
  recipient: string;
  product: string;
  flightMinutes: number;
  expiresAt: Date;
  redeemUrl: string;
  test?: boolean;
  mobile?: boolean;
};

async function asset(file: string) {
  const response = await fetch('/voucher-aircraft/certificate/' + file);
  if (!response.ok) throw new Error('Could not load the voucher design.');
  return response.arrayBuffer();
}

// The artwork is public. Names, codes and QR links are drawn locally in the
// browser and never sent to a QR or PDF service.
export async function trialVoucherCertificate(input: Certificate) {
  const { flightMinutes, code, recipient, redeemUrl, expiresAt, mobile } = input;
  const slot = trialVoucherSlotMinutes(flightMinutes);
  const expiry = voucherExpiryLabel(expiresAt);
  const archer = /archer|pa[- ]?28/i.test(input.product);
  const aircraft = archer ? 'PA-28 Archer' : /tecnam/i.test(input.product) ? 'Tecnam P92' : '';
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setAuthor('Bendigo Flying Club');
  doc.setTitle('Your trial flight | Bendigo Flying Club');
  const [art, logo, regular, bold, serif] = await Promise.all([
    asset(archer ? 'archer.jpg' : 'tecnam.jpg').then(bytes => doc.embedJpg(bytes)),
    asset('club.png').then(bytes => doc.embedPng(bytes)),
    ...['dmsans500', 'dmsans700', 'fraunces600'].map(async font => doc.embedFont(await asset(font + '.ttf'))),
  ] as const);
  const width = mobile ? 390 : 841.89;
  const height = mobile ? 714 : 595.28;
  const page = doc.addPage([width, height]);
  const margin = mobile ? 10 : 15;
  const artWidth = width - 2 * margin;
  const top = margin + artWidth / 2.4;
  const ink = rgb(.035,.157,.275);
  const teal = rgb(.03,.38,.43);
  const paper = rgb(1,.98,.936);
  const mint = rgb(.91,.945,.915);
  const rule = rgb(.62,.7,.66);
  const rect = (x: number, y: number, w: number, h: number, color = ink) =>
    page.drawRectangle({ x, y: height - y - h, width: w, height: h, color });
  const label = (value: string, x: number, y: number, font: PDFFont, size: number,
    align: 'left' | 'right' | 'center' = 'left', color = ink, maxWidth = width) => {
    const text = value.replace(/\s+/g, ' ').trim();
    const fitted = Math.min(size, size * maxWidth / Math.max(1, font.widthOfTextAtSize(text, size)));
    const length = font.widthOfTextAtSize(text, fitted);
    page.drawText(text, { x: x - length * (align === 'left' ? 0 : align === 'right' ? 1 : .5),
      y: height - y, size: fitted, font, color });
  };
  const link = (target: string, x: number, y: number, w: number, h: number) => {
    page.node.addAnnot(doc.context.register(doc.context.obj({
      Type: 'Annot', Subtype: 'Link', Rect: [x, height - y - h, x + w, height - y],
      Border: [0, 0, 0], A: { Type: 'Action', S: PDFName.of('URI'), URI: PDFString.of(target) },
    })));
  };
  const qr = (cx: number, y: number, size: number) => {
    const { modules } = QRCode.create(redeemUrl, { errorCorrectionLevel: 'Q' });
    const step = size / (modules.size + 8);
    const x = cx - size / 2;
    rect(x, y, size, size, rgb(1,1,1));
    for (let row = 0; row < modules.size; row++) {
      for (let col = 0; col < modules.size; col++) {
        if (modules.get(row, col)) rect(x + (col + 4) * step, y + (row + 4) * step, step + .04, step + .04);
      }
    }
    link(redeemUrl, x, y, size, size);
  };
  const bookButton = (x: number, y: number, w: number, h: number) => {
    rect(x, y, w, h);
    label('Book your flight', x + w / 2, y + h * .64, bold, mobile ? 16 : 12, 'center', paper);
    link(redeemUrl, x, y, w, h);
  };
  rect(0, 0, width, height, paper);
  page.drawImage(art, { x: margin, y: height - top, width: artWidth, height: top - margin });
  rect(margin, top - 1.2, artWidth, 2.4, rgb(.92,.64,.25));
  const title = input.test ? 'TRIAL FLIGHT GIFT VOUCHER   /   TEST' : 'TRIAL FLIGHT GIFT VOUCHER';
  const invitation = aircraft ? 'Take the controls of a ' + aircraft + ' over' : 'Fly over';
  const facts = [
    ['FLIGHT TIME', flightMinutes + ' minutes'],
    ['WITH BRIEFING', slot + ' minutes total'],
    ['DEPARTURE', 'Bendigo Airport'],
    ['BOOK BY', expiry],
  ];
  const phone = '(03) 5443 8395';
  const email = 'bfc@bendigoflyingclub.com.au';
  if (mobile) {
    const cx = width / 2;
    label(title, cx, top + 32, bold, 12, 'center', teal);
    label(recipient, cx, top + 80, serif, 42, 'center', ink, 332);
    label(invitation, cx, top + 109, regular, 15, 'center', ink, 340);
    label('Bendigo with a club instructor.', cx, top + 129, regular, 15, 'center');
    facts.forEach(([name, value], i) => {
      const y = top + 147 + i * 40;
      rect(30, y, width - 60, .55, rule);
      label(name, 30, y + 24, bold, 10.8, 'left', teal);
      label(value, width - 30, y + 25, bold, 15.8, 'right', ink, 205);
    });
    const band = top + 313;
    rect(margin, band, artWidth, 142, mint);
    for (let x = 14; x < width - 14; x += 7) rect(x, band, 3.5, .8, rule);
    qr(83, band + 10, 105);
    label('Scan to book', 83, band + 131, bold, 11, 'center');
    label('VOUCHER CODE', 254, band + 32, bold, 11, 'center', teal);
    label(code, 254, band + 57, bold, 18, 'center', ink, 207);
    bookButton(151, band + 74, 206, 46);
    page.drawImage(logo, { x: 30, y: 34, width: 68, height: 43 });
    label(phone, 360, height - 60, bold, 14, 'right');
    label(email, 360, height - 36, regular, 13, 'right', teal);
    link('tel:+61354438395', 200, height - 78, 160, 24);
    link('mailto:' + email, 130, height - 54, 230, 24);
  } else {
    const stub = 593;
    const cx = (stub + width - margin) / 2;
    rect(stub, top + 1.2, width - margin - stub, height - top - margin - 1.2, mint);
    for (let y = top + 9; y < height - 22; y += 7) rect(stub, y, .8, 3.5, rule);
    label(title, 41, top + 31, bold, 12, 'left', teal);
    label(recipient, 40, top + 80, serif, 46, 'left', ink, 432);
    page.drawImage(logo, { x: 495, y: height - top - 75, width: 69, height: 43 });
    label(invitation + ' Bendigo with a club instructor.', 41, top + 104, regular, 14, 'left', ink, 525);
    rect(41, top + 123, 526, .55, rule);
    facts.forEach(([name, value], i) => {
      const x = [41, 142, 278, 414][i];
      if (i) rect(x - 12, top + 139, .6, 31, rule);
      label(name, x, top + 146, bold, 9.7, 'left', teal);
      label(value, x, top + 168, bold, 14.4, 'left', ink, [85, 115, 115, 152][i]);
    });
    rect(41, top + 183, 526, .55, rule);
    label('Need help booking?', 41, top + 207, bold, 11);
    label(phone, 225, top + 207, regular, 11, 'left', teal);
    label(email, 567, top + 207, regular, 11, 'right', teal);
    link('tel:+61354438395', 222, top + 193, 90, 20);
    link('mailto:' + email, 385, top + 193, 184, 20);
    label('SCAN TO BOOK', cx, top + 24, bold, 11, 'center', teal);
    qr(cx, top + 32, 94);
    bookButton(cx - 79, top + 133, 158, 30);
    label('VOUCHER CODE', cx, top + 185, bold, 9.7, 'center', teal);
    label(code, cx, top + 207, bold, 16.5, 'center', ink, 206);
  }
  page.drawRectangle({ x: margin, y: margin, width: artWidth, height: height - 2 * margin,
    borderWidth: 1, borderColor: ink });
  return doc.save();
}

export async function downloadTrialVoucher(input: Certificate, filename: string) {
  const bytes = await trialVoucherCertificate(input);
  const blob = new Blob([Uint8Array.from(bytes).buffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Give mobile browsers time to open the download before releasing the URL.
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
