# Trial Flight Gift Vouchers

This checklist covers the Bendigo Flying Club trial instructional flight voucher flow.

## Customer Flow

- Public sales page: `/trial-flight-gift-vouchers`
- Voucher redemption and restricted booking page: `/trial-flight-voucher`
- Voucher links should use `voucherCode` or `code` in the query string so the code is prefilled.
- A redeemed voucher creates a restricted `trial_voucher` portal account. That account must only be used to choose the voucher booking time.

## Admin Flow

- Admin page: `/gift-vouchers`
- Create one product per voucher type, for example Tecnam and PA-28 Archer.
- Configure:
  - voucher duration in minutes
  - price in AUD including GST and, for Stripe Connect only, mode-specific Stripe prices
  - eligible aircraft mode or selected aircraft
  - instructors allowed to fly that voucher
  - email subject/body and booking instructions
- A product should not be activated unless there is at least one serviceable matching aircraft and at least one selected instructor qualified for one of those aircraft.

## Availability Rules

- Booking block = voucher flight duration plus 30 minutes.
- Tecnam vouchers can use any serviceable matching Tecnam.
- Archer vouchers require a serviceable PA-28 Archer.
- The instructor must be rostered/available, not absent, and qualified for the aircraft.
- Voucher bookings are created through the database function `book_trial_flight_voucher_slot` so overlap and eligibility checks are enforced server-side.

## Database Security Invariants

- Voucher holder accounts use `portal_access_scope = trial_voucher` and must stay restricted to the voucher booking flow.
- Trial voucher accounts may read only their own voucher and their own linked voucher booking.
- Normal CRM tables such as training records, flight logs, invoices, safety data, student documents, syllabi, and matrix assessments must stay behind `current_user_has_full_portal_access()`.
- Voucher product and voucher tables must have row-level security enabled.
- Voucher booking creation must go through the service-role Edge Function path and the `book_trial_flight_voucher_slot` database function.
- The `prevent_trial_voucher_booking_overlap` booking trigger must remain installed so direct booking inserts/updates cannot bypass duration, overlap, aircraft, instructor, roster, or endorsement checks.

## Required Supabase Edge Function Secrets

Set these in the Supabase project Edge Function secrets before enabling live voucher sales:

- `PUBLIC_SITE_URL`
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `SUPABASE_ANON_KEY`
- `BREVO_API_KEY`
- `BREVO_SENDER_EMAIL`
- `BREVO_SENDER_NAME`
- `TRIAL_VOUCHER_INTERNAL_SECRET`
- `TRIAL_VOUCHER_CRON_SECRET`

Use the Stripe credentials for the chosen deployment below.

`TRIAL_VOUCHER_INTERNAL_SECRET` is used when one voucher function calls another internally.
`TRIAL_VOUCHER_CRON_SECRET` protects scheduled recipient email delivery.

## Required GitHub Actions Secrets

Set these repository secrets:

- `SUPABASE_ACCESS_TOKEN`
- `SUPABASE_AU_DB_URL`
- `SUPABASE_AU_URL`
- `SUPABASE_AU_PROJECT_REF`
- `SUPABASE_AU_ANON_KEY`
- `TRIAL_VOUCHER_CRON_SECRET`

Quality gates check the Edge Functions before the protected production release. The due-email workflow calls `send-trial-voucher-email` every 10 minutes to send scheduled recipient voucher emails.

## Direct Stripe setup for BFC

1. Use the club’s live Stripe account. Give a restricted key Checkout Sessions write access and read access for webhook endpoints, events, products, prices, payments, payment intents, charges, refunds and disputes. Save it only in Supabase Edge Function Secrets as `STRIPE_LIVE_DIRECT_KEY`. Other features such as saving a payment method or charging off-session require separate permission review before enabling them.
2. Open **Settings → Integrations → Stripe payments → Setup instructions**. Use one live snapshot event destination for **your account** at `https://<project-ref>.supabase.co/functions/v1/trial-voucher-stripe-webhook`. Subscribe to the events listed there. Store that endpoint’s signing secret as `STRIPE_LIVE_DIRECT_WEBHOOK_SECRET` in Supabase. Keep both values out of Git, browser variables, portal forms and the database.
3. Once the functions and both secrets are deployed, enable the destination. Sign in as an admin with MFA, refresh the integration, choose **Verify and connect Stripe** and verify the club name and account ID. The portal checks the expected club identity, event read access and endpoint configuration. It checks Australian AUD card and payout capability separately before money can be taken. Stripe only reveals the signing secret in its dashboard. Verify actual signed delivery separately before rollout.
4. Linking leaves voucher checkout paused. The billing payment method, Xero clearing account, voucher posting and renewal automation are separate controls. Check the accounting configuration before opening any sales. The direct flow uses the active portal price and selected extras in AUD, including GST. Existing vouchers retain their original totals.
5. For a key change, pause sales first. Keep the account and signing secret in place for pending payments. Rotating to another account blocks checkout and event processing. Reconcile pending payments before disconnecting.

### Restricted keys and verification

An operator confirms the Australian club account and its own live endpoint through an independent authenticated Stripe connection. Store the verified identity as a JSON object named `bfc_direct_stripe_identity_v1` in Supabase Vault. Include `accountId`, `endpointId`, `name`, `url`, `country` (AU) and `currency` (aud). Keep API keys and webhook signing secrets in Edge Function Secrets only. The service-only database function returns just the identity fields.

The restricted key must retrieve the exact live endpoint by ID. Its URL and event subscriptions must match the portal and the key must be able to read Events. MFA confirmation repeats verification. A new webhook needs independent verification and a new identity record before linking it. Linking and reconciling payments do not require a recent account update. New payments separately require evidence of current card and payout eligibility from the account API or a recent matching Stripe update. An absent context is acceptable only for an own-account update verified with the linked endpoint. Mismatched contexts are rejected.

After release the read-only worker check tests the deployed key. It reports identity and payment readiness separately. It cannot link an account, change settings or make a payment. A real signed delivery is a separate check.

### Platform deployments and test mode

Stripe Connect still uses the mode-specific platform secret, publishable key, webhook signing secret and Connect client ID. Keep the direct secrets unset for a platform deployment. Test mode always uses the separate test credentials. Use **Create checkout price** in the voucher product editor to create the relevant mode’s price. Never reuse live prices in test mode.

## Verification Before Live Sales

Run these repo checks:

```bash
npm run check:vouchers
npm run test:vouchers
npx --yes deno run --node-modules-dir=false tests/stripe-direct-handlers.ts
npx --yes deno check --node-modules-dir=false supabase/functions/trial-voucher-public/index.ts
npx --yes deno check --node-modules-dir=false supabase/functions/trial-voucher-admin/index.ts
npx --yes deno check --node-modules-dir=false supabase/functions/create-trial-voucher-checkout/index.ts
npx --yes deno check --node-modules-dir=false supabase/functions/send-trial-voucher-email/index.ts
npx --yes deno check --node-modules-dir=false supabase/functions/trial-voucher-stripe-webhook/index.ts
npm run build
```

Then verify live:

- Migrations have run on the Supabase project.
- All five voucher Edge Functions are deployed.
- Run the live smoke test against the deployed project:

```bash
SUPABASE_URL=https://<project-ref>.supabase.co SUPABASE_ANON_KEY=<anon-key> npm run smoke:vouchers
```

Optional smoke-test variables:

- `VOUCHER_TEST_CODE` verifies a real issued voucher code.
- `TRIAL_VOUCHER_CRON_SECRET` verifies the scheduled due-email endpoint.

- A public customer can see only active and ready voucher products.
- A test checkout creates a voucher and sends the styled voucher email.
- Scheduled recipient delivery sends only after the selected delivery time.
- A voucher code/link verifies and creates a restricted account with full name, email, and phone only.
- The restricted account cannot access normal CRM pages or the public sales page while signed in.
- Password setup/reset links for voucher accounts return to `/trial-flight-voucher`.
- Available slots respect aircraft, instructor, duration plus 30 minutes, instructor absence, and existing bookings.
- Booking a slot creates a normal booking linked to the voucher.
- Direct database booking attempts with the wrong duration, unavailable aircraft/instructor, wrong aircraft type, unqualified instructor, or overlapping time are rejected.
