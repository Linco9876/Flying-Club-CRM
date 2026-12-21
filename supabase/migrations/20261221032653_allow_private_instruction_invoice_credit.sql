-- Private instruction is priced by instruction type. Its approved invoice can
-- accept partial account credit without changing the rate or its accounting.
do $$
declare
  claim text := pg_get_functiondef('public.claim_manual_flight_invoice_review(uuid,uuid,uuid,text,jsonb,text)'::regprocedure);
  prior_guard constant text := $old$or coalesce(review.quote->>'mode','') not in ('prepaid','payg')$old$;
begin
  if position(prior_guard in claim) = 0 then
    raise exception 'Review the flight invoice credit claim before extending its allowed rates.';
  end if;
  execute replace(claim, prior_guard, $new$or (
        coalesce(review.quote->>'mode','') not in ('prepaid','payg')
        and not (
          coalesce(review.quote->>'mode','') = 'other'
          and coalesce(flight.aircraft_id::text, '') = '00000000-0000-4000-8000-000000000001'
          and coalesce(review.quote->'basis'->>2, '') = flight.aircraft_id::text
          and lower(trim(coalesce(review.quote->>'rateName',''))) in ('ga instruction', 'raaus instruction')
          and review.quote->>'creditCapCents' is null
          and coalesce(jsonb_array_length(review.quote->'replacedInvoices'), 0) = 0
        )
      )$new$);
end $$;

select private.assert_function_permission_manifest();
