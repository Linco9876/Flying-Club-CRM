import { dateLabel } from './membershipRenewal.ts';
import { dollars, portal, renewalUrl } from './renewalPolicy.ts';

const esc = (s: string) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!),
  );
export const refundText =
  'Please allow up to 10 business days for the funds to reach your account. If you haven’t received the funds or heard from us by then, please contact the club.';
export function letter(
  input: {
    name: string;
    stage: string;
    period: string;
    product: string;
    fee: number;
    due: string;
    end: string;
    gift?: number;
    credit?: number;
    auto?: boolean;
    creditFirst?: boolean;
    stats?: { hours: number; aircraft: number; landings: number };
    exit?: any;
    guardian?: boolean;
    bank?: any;
    ref?: string;
  },
) {
  const { name, stage, period, product, fee, due, end, gift = 0, credit = 0, stats, exit, bank, ref } = input;
  const link = renewalUrl(period);
  const actions = {
    paid: 'View membership card',
    cancelled: 'View cancellation',
    transfer: 'View payment details',
    notice: 'Manage automatic renewal',
    processing: 'Check payment status',
    stopped: 'Manage membership',
  };
  const action = actions[stage as keyof typeof actions] || 'Review my renewal';
  const intro =
    'Thank you for being part of Bendigo Flying Club. Your support keeps our aircraft flying and helps new pilots take their first steps in aviation.';
  const headings: Record<string, string> = {
    paid: 'You’re ready for another year',
    transfer: 'Your bank transfer details',
    notice: 'Your annual payment is coming up',
    failed: 'Please check your payment',
    abandoned: 'Pick up where you left off',
    cancelled: 'Thank you for being part of the club',
    final: 'A final reminder about your membership',
    processing: 'We’re confirming your payment',
    due: 'Your membership is due today',
    stopped: 'Automatic renewal is off',
  };
  const title = headings[stage] ||
    (stage.startsWith('overdue') ? 'Your renewal is overdue' : 'Another year of flying awaits');
  const details: string[] = [];
  const total = dollars(fee + gift - credit);
  if (stage === 'cancelled') {
    details.push(
      'Your Bendigo Flying Club membership ends on ' + dateLabel(exit.effective) +
        '. Automatic renewal has stopped. We’d love to welcome you back.',
    );
    if (exit.status === 'review') {
      details.push(
        'Our team will check your remaining credit and contact you. No refund or donation has been assumed.',
      );
    }
    if (exit.donation) {
      details.push('Thank you for pledging ' + dollars(exit.donation) + ' to the club scholarship program.');
    }
    if (exit.refund) details.push('Refund requested for ' + dollars(exit.refund) + '. ' + refundText);
  } else if (stage === 'stopped') {
    details.push('Future automatic payments have stopped. Your current membership remains unchanged.');
  } else if (stage === 'processing') {
    details.push(
      'Your direct debit is processing. There’s no need to pay again. We’ll confirm your renewal when the bank confirms payment.',
    );
  } else if (stage === 'paid') {
    details.push(
      'We received your payment. Your ' + product + ' membership is confirmed until ' + dateLabel(end) +
        '. Thank you for supporting the club.',
    );
  } else if (stage === 'transfer') {
    details.push(
      'Transfer ' + total + ' to ' + bank.name + '. BSB ' + bank.bsb + ' · Account ' + bank.account +
        '. Please use reference ' + ref + '. We’ll confirm your renewal after the payment is matched.',
    );
  } else {
    if (stage === 'failed') {
      details.push(
        'We couldn’t complete your payment. Check your payment method or choose another way to renew.',
      );
    } else if (stage === 'final') {
      details.push(
        'Your membership will end on ' + dateLabel(end) +
          ' if the fee remains unpaid. Please get in touch if you need help.',
      );
    } else if (stage === 'notice') {
      details.push(
        'We plan to collect ' + total + ' on ' + dateLabel(due) +
          '. You can change or stop automatic payments before then.' + (input.creditFirst
            ? ' We’ll use available prepaid funds first. If the confirmed split changes, we’ll ask you to review it.'
            : ''),
      );
    } else details.push(intro);
    if (input.auto && stage !== 'notice') {
      details.push('Automatic renewal is selected. We’ll notify you before collecting payment.');
    } else if (stage !== 'notice') {
      details.push(
        'Use your prepaid funds or choose how to pay. You can also change or cancel your membership.',
      );
    }
  }
  const summary = ['cancelled', 'stopped', 'processing'].includes(stage) ? [] : [
    product + ' membership · ' + dollars(fee),
    ...(gift ? ['Scholarship gift · ' + dollars(gift)] : []),
    ...(credit ? ['Prepaid funds · −' + dollars(credit)] : []),
    ...(stage === 'paid' ? [] : ['Due ' + dateLabel(due)]),
  ];
  const flying = stats?.hours && stats.hours > 0
    ? stats.hours.toFixed(1) + ' hours flown · ' + stats.aircraft + ' aircraft · ' + stats.landings +
      ' landings'
    : '';
  const greeting = input.guardian ? 'For the parent or guardian of ' + name + ',' : 'Hi ' + name + ',';
  const help = 'Need help? Call 0497 977 974 or email bfc@bendigoflyingclub.com.au.';
  const text = [title, greeting, ...details, ...summary, flying, action, link, help].filter(Boolean).join(
    '\n\n',
  );
  const html =
    '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0;background:#edf2f9"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:22px 10px">' +
    '<table width="600" role="presentation" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:white;border-radius:14px;overflow:hidden"><tr><td bgcolor="#102747" style="padding:18px 22px;color:#ffffff;font:bold 17px Arial"><table data-bfc-email-branding-slot="true" role="presentation" width="100%"><tr><td>Bendigo Flying Club</td></tr></table></td></tr><tr><td style="padding:22px">' +
    '<div style="font:16px/1.55 Arial,sans-serif;color:#142541;background:#fff;text-align:left">' +
    (stage === 'issued' || stage === 'upcoming-30'
      ? '<img alt="" src="' + portal +
        '/trial-flight-bendigo.webp" width="560" style="width:100%;max-width:560px;height:auto;max-height:205px;object-fit:cover;object-position:center 94%">'
      : '') +
    '<h1 style="font-size:26px;line-height:1.2;color:#112b50">' + esc(title) + '</h1><p>' + esc(greeting) +
    '</p>' + details.map((s) => '<p>' + esc(s) + '</p>').join('') +
    (summary.length
      ? '<table role="presentation" width="100%" cellpadding="15"><tr><td bgcolor="#eef5ff" style="color:#133156;line-height:1.8">' +
        summary.map(esc).join('<br>') + '</td></tr></table>'
      : '') +
    (flying ? '<p><strong>Your year in the logbook</strong><br>' + esc(flying) + '</p>' : '') +
    '<table role="presentation" cellpadding="0" style="margin:22px 0"><tr><td bgcolor="#144ec5" style="padding:14px 22px;border-radius:8px"><a style="color:white;text-decoration:none;font-weight:bold" href="' +
    esc(link) + '">' + action + '</a></td></tr></table>' +
    '<p style="font-size:14px;color:#41536c">Need help? <a href="tel:+61497977974">0497 977 974</a> · <a href="mailto:bfc@bendigoflyingclub.com.au">Email the club</a></p></div></td></tr></table></td></tr></table></body></html>';
  return {
    subject: 'Bendigo Flying Club | ' + title,
    text,
    html,
    sms: 'BFC membership: ' + title + '. ' + (stage === 'final' ? 'Ends ' + dateLabel(end) + '. ' : '') + link,
  };
}
