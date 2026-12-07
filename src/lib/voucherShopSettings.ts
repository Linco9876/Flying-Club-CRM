import { supabase } from './supabase';
import { voucherShopContentFrom, type VoucherShopContent } from '../utils/voucherShopContent';

export async function loadVoucherShopSettings() {
  const { data, error } = await supabase
    .from('trial_voucher_shop_settings')
    .select('content, revision')
    .eq('id', true)
    .single();
  if (error) throw error;
  return { content: voucherShopContentFrom(data.content), revision: Number(data.revision) };
}

export async function updateVoucherShopSettings(content: VoucherShopContent, revision: number) {
  const { data, error } = await supabase
    .from('trial_voucher_shop_settings')
    .update({ content, revision: revision + 1 })
    .eq('id', true)
    .eq('revision', revision)
    .select('revision')
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    throw new Error('The public page changed since you opened it, or your admin session expired. Reload the settings before saving again.');
  }
  return Number(data.revision);
}
