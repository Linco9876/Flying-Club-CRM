# Annual membership renewals

## Release status

Prepared for review. Keep checkout, delivery and annual automation off. Applying the migration does not enable any of them. The change covers annual renewals starting in July 2027. First-time applications and existing Xero invoices keep their separate workflows.

### Checks before launch

1. Verify the annual fees, July dates, grace period and reminder schedule under Membership. Allow at least 14 days for an automatic payment notice. Check the annual forecast, fee exemptions, missing Xero contacts, duplicate memberships and outstanding membership changes.
2. Confirm each junior’s guardian and authority directly. An administrator must link a separate portal account whose email is verified. A training declaration alone does not grant billing access. A changed account address suspends guardian access until verified again. Junior payments require an active choice each year.
3. Independently verify the club bank details and check Xero posting permissions, membership and scholarship mappings, Stripe clearing account and the existing worker credentials. Leaving bank details blank hides bank transfer. The portal requires a linked Xero contact. Confirm the club’s Stripe connection, BECS capability, mandate terms and signed Checkout and PaymentIntent events. Keep production credentials out of fixtures.
4. Provision a dedicated random 32-byte base64 key in the Supabase secret named `RENEWAL_REFUND_KEY`. Keep a protected backup. Preserve that key until all open refunds are resolved. Without it, members can request contact from the club. Only a separately authenticated administrator can view approved banking details. Processing removes the encrypted details from the active record. Keep bank details out of free text.
5. Validate Brevo transactional sender and SMS settings and the message event API. Review the invitation, pending, transfer, receipt, cancellation and final templates in the admin preview. Check inbox rendering, provider delivery receipts, signed settlement events and Xero reconciliation in a controlled environment before authorising a live campaign. The local tests replace providers and send no messages.

### Controls

- `BFC_RENEWAL_CHECKOUT` must equal `enabled` for the new member flow and payment worker. `BFC_RENEWAL_DELIVERY` must also equal `enabled` for messages, including test sends. Both are locked when unset. Keep both unset until separately authorised.
- The annual campaign also requires a verified administrator to enable it in Annual renewals and requires the configured start date. The existing ten-minute scheduler handles the work. The daily Xero job refreshes existing invoices.
- Pause the campaign to stop new renewals and collections. Already submitted payments can still settle. The worker continues handling existing orders and cancellations. Disabling delivery prevents mail and SMS, including cancellation confirmations. Disabling checkout stops processing, so reconcile in-flight orders before taking it offline.
- Flying highlights are off by default. Select the first year with reliable data, no earlier than July 2028. The invitation omits this section when no eligible hours are recorded.
- Use a verified account and a payment reference for each exception. Never try collecting a second time to resolve a missing accounting confirmation.

## How to handle payments

Opening the invitation creates no invoice. Bank transfer is the explicit exception to payment first. Confirming that method produces an invoice and transfer reference. A member’s report of a transfer never clears the invoice. Check the matching receipt in Xero. Prepaid funds are checked again before allocating. Scholarship credit notes are excluded from refundable balances and renewal credit. A separate gift is optional and repeating it requires separate consent.

Only a confirmed successful Stripe payment can proceed to invoice posting. Direct debit may stay pending for several days. Automatic collection requires advance delivery evidence, unchanged authority, matching fee, gift and credit split, and the due date. A payment in review needs a staff comparison of the order, the provider payment, the Xero reference and any allocations. Document any reconciliation before releasing funds. Never send another payment request while the first is uncertain.

Stopping automatic renewal keeps membership. A member may also resign immediately or keep a paid term to its end. A cancellation stops future collection immediately. A payment already in progress goes to staff review. The portal accepts requests to donate, refund, split remaining eligible funds or speak to staff. Finance verifies and records the actual transfer or scholarship allocation separately, then marks it processed with the transaction reference. The target is ten business days. The displayed follow-up date counts weekdays, so staff should check public holidays.

## Repeatable offline checks

Run in the repository with project dependencies installed. The database test creates fixture roles in an empty disposable PostgreSQL database and rolls back. Never target the hosted database.

```sh
npm run quality:ratchet
npm run audit:migrations:local
npm run audit:function-permissions
node tests/run-membership-renewal-browser.mjs
psql -X -v ON_ERROR_STOP=1 -f tests/database/payment-first-renewal.sql
deno check --no-lock --node-modules-dir=false supabase/functions/{membership-renewals,xero-sync,trial-voucher-stripe-webhook}/index.ts
deno test --no-lock --node-modules-dir=false --allow-read --allow-env=BREVO_API_KEY,BREVO_SENDER_EMAIL supabase/functions/_shared/{renewalSettlement,paymentFirstRenewal,membershipRenewal,manualMembershipCredit,manualMembershipInvoice,membershipApplicationBilling,membershipBilling,savedXeroBalances}.test.ts
```

The browser suite uses synthetic members. It blocks requests outside its temporary Vite server. It uses Playwright Chromium or the binary specified in `CHROMIUM_PATH`. The settlement suite exercises the real allocation logic with in-memory substitutes for Xero and the database. No external payment, email or SMS permissions are needed.
