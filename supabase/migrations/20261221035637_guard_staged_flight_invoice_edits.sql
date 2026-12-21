-- Serialize an in-place invoice edit with ordinary payment and invoice actions.
do $$
declare
  claim text := pg_get_functiondef('public.claim_manual_flight_invoice_review(uuid,uuid,uuid,text,jsonb,text)'::regprocedure);
  flight_guard text := pg_get_functiondef('private.guard_manual_flight_invoice()'::regprocedure);
  old_action constant text := $old$if p_action not in ('retry','refresh','credit','confirm-credit','resolve')$old$;
  old_flight_guard constant text := $old$or review.quote ? 'overpaymentOperation' then$old$;
begin
  if position(old_action in claim) = 0 or position(old_flight_guard in flight_guard) = 0 then
    raise exception 'Review the flight invoice locks before enabling in-place edits.';
  end if;
  execute replace(claim, old_action, $new$
    if review.quote ? 'invoiceEdit' and p_action <> 'edit-in-place' then
      raise exception 'Complete the existing invoice edit before taking another action.';
    end if;
    if p_action='edit-in-place' and (
      review.status not in ('invoiced','correction_required') or review.xero_invoice_id is null
      or review.credit_review_required or review.quote ? 'overpaymentOperation' or review.quote ? 'replacement'
      or p_quote->'basis' is distinct from private.manual_flight_invoice_basis(flight)
    ) then
      raise exception 'The flight or invoice changed after review. Check the edit before continuing.';
    end if;
    if p_action not in ('retry','refresh','credit','confirm-credit','resolve','edit-in-place')$new$);
  execute replace(flight_guard, old_flight_guard,
    $new$or review.quote ? 'overpaymentOperation' or review.quote ? 'invoiceEdit' then$new$);
end $$;

create index manual_flight_invoice_edit_credit_hold_idx
  on public.manual_flight_invoice_reviews ((quote->'invoiceEdit'->>'heldContactId'))
  where status='correction_required' and quote ? 'invoiceEdit';

select private.assert_function_permission_manifest();
