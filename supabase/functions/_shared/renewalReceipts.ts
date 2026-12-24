import { check, deliveryAllowed } from './renewalPolicy.ts';

// Acceptance by the mail API is not delivery. Only use events tied to this message.
export function receipt(row: any, events: any[], now: Date) {
  const stamp = now.toISOString();
  const envelope = String(row.provider_id || '').replace(/[<>]/g, '');
  const matches = events.filter((e) => envelope && String(e.messageId || '').replace(/[<>]/g, '') === envelope);
  const event = (e: any) => String(e.event).replace(/[^a-z]/gi, '').toLowerCase();
  const bounce = matches.some((e) =>
    ['hardbounce', 'blocked', 'invalid', 'spam', 'error', 'unsubscribed'].includes(event(e))
  );
  const delivered = matches.find((e) =>
    event(e) === 'delivered' && Date.parse(e.date) <= now.getTime() &&
    Date.parse(e.date) >= Date.parse(row.sent_at) - 60000
  );
  if (!bounce && delivered) {
    return {
      checked_at: stamp,
      delivered_at: new Date(Math.max(Date.parse(row.sent_at), Date.parse(delivered.date))).toISOString(),
    };
  }
  if (bounce || now.getTime() - Date.parse(row.sent_at) > 48 * 3600000) {
    return {
      checked_at: stamp,
      status: 'unknown',
      error: bounce ? 'Email could not be delivered. Check the contact.' : 'Email delivery was not confirmed.',
    };
  }
  return { checked_at: stamp };
}
export async function checkReceipts(db: any) {
  if (!deliveryAllowed()) return;
  const key = Deno.env.get('BREVO_API_KEY');
  if (!key) return;
  const rows = check<any[]>(
    await db.from('membership_renewal_deliveries').select('id,provider_id,sent_at,stage,dedup_key')
      .eq('channel', 'email').eq('status', 'sent').is('delivered_at', null).gte(
        'sent_at',
        new Date(Date.now() - 7 * 86400000).toISOString(),
      )
      .or('checked_at.is.null,checked_at.lt.' + new Date(Date.now() - 3600000).toISOString()).order(
        'checked_at',
        { nullsFirst: true },
      ).limit(20),
  );
  for (const row of rows) {
    let events = [];
    try {
      if (row.provider_id) {
        const url = new URL('https://api.brevo.com/v3/smtp/statistics/events');
        url.searchParams.set('messageId', row.provider_id);
        const res = await fetch(url, { headers: { 'api-key': key }, signal: AbortSignal.timeout(3000) });
        if (!res.ok) break;
        events = (await res.json()).events || [];
      }
      const patch = receipt(row, events, new Date());
      check(await db.from('membership_renewal_deliveries').update(patch).eq('id', row.id).eq('status', 'sent'));
      if (patch.status === 'unknown' && row.stage === 'cancelled') {
        await db.from('renewal_exits').update({ notification_failed: true }).eq(
          'id',
          row.dedup_key.split(':')[0],
        );
      }
    } catch {
      break;
    }
  }
}
