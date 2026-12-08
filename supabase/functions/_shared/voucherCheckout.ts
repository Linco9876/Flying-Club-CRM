import { billingActionsEnabled } from "./billingActions.ts";

export const voucherCheckoutEnabled = async (adminClient: any): Promise<boolean> => {
  const { data, error } = await adminClient.from("stripe_connect_settings")
    .select("voucher_checkout_enabled").eq("id", true).maybeSingle();
  if (error) throw error;
  return data?.voucher_checkout_enabled ?? await billingActionsEnabled(adminClient);
};

export const assertVoucherCheckoutEnabled = async (adminClient: any) => {
  if (!(await voucherCheckoutEnabled(adminClient))) {
    throw Object.assign(new Error(
      "Online voucher checkout is unavailable. Please contact Bendigo Flying Club to buy a voucher.",
    ), { status: 409 });
  }
};
