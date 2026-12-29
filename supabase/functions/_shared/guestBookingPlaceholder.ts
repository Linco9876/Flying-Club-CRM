import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

// Calendar rows require a student foreign key even for a guest. One disabled
// internal identity serves every visitor. No customer data enters Auth.
const email = "guest-booking-placeholder@membersflight.local";
const name = "Guest / Casual Booking";

export async function ensureGuestBookingPlaceholder(admin: SupabaseClient): Promise<string> {
  const find = async () => {
    const { data, error } = await admin.from("users").select("id,is_active,portal_access_scope")
      .eq("email", email).maybeSingle();
    if (error) throw error;
    if (data && (data.is_active !== false || data.portal_access_scope !== "guest_placeholder")) {
      throw new Error("The guest booking placeholder needs staff review.");
    }
    return data?.id;
  };
  const existing = await find();
  if (existing) return existing;
  // A fresh club can take a voucher booking before staff make a casual one.
  const { data, error } = await admin.auth.admin.createUser({
    email, password: crypto.randomUUID() + "Aa1!", email_confirm: true,
    user_metadata: { name, role: "student" },
  });
  if (error || !data.user?.id) {
    const concurrent = await find();
    if (concurrent) return concurrent;
    throw error || new Error("Could not prepare guest bookings.");
  }
  const { error: saveError } = await admin.from("users").upsert({
    id: data.user.id, email, name, role: "student", portal_access_scope: "guest_placeholder", is_active: false,
  }, { onConflict: "id" });
  if (saveError) throw saveError;
  return data.user.id;
}
