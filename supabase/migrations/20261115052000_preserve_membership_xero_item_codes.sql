-- Preserve exact existing Xero item codes; keep accounts and permissions unchanged.
create or replace function public.save_membership_products(p_products jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_product jsonb;
  v_id uuid;
  v_code text;
  v_name text;
  v_fee numeric;
  v_saved integer := 0;
begin
  if not public.current_user_is_admin() then
    raise exception 'Administrator access is required';
  end if;
  if jsonb_typeof(p_products) <> 'array'
     or jsonb_array_length(p_products) < 1
     or jsonb_array_length(p_products) > 50 then
    raise exception 'Provide between 1 and 50 membership products';
  end if;

  if exists (
    select 1
    from (
      select lower(btrim(product->>'code')) as code, count(*) as occurrences
      from jsonb_array_elements(p_products) as products(product)
      group by lower(btrim(product->>'code'))
    ) duplicates
    where duplicates.code = '' or duplicates.occurrences > 1
  ) then
    raise exception 'Membership product codes must be present and unique';
  end if;

  for v_product in select value from jsonb_array_elements(p_products)
  loop
    v_code := lower(btrim(coalesce(v_product->>'code', '')));
    v_name := btrim(coalesce(v_product->>'name', ''));
    v_fee := coalesce((v_product->>'annualFee')::numeric, 0);
    v_id := case
      when coalesce(v_product->>'id', '') ~
        '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$'
        then (v_product->>'id')::uuid
      else null
    end;

    if v_code !~ '^[a-z0-9][a-z0-9_-]{1,49}$' then
      raise exception 'Invalid membership product code: %', v_code;
    end if;
    if char_length(v_name) < 2 then
      raise exception 'Every membership product needs a name';
    end if;
    if v_fee < 0 then
      raise exception 'Membership fees cannot be negative';
    end if;

    if v_id is not null and exists (
      select 1 from public.membership_classes where id = v_id
    ) then
      update public.membership_classes
      set
        name = v_name,
        description = btrim(coalesce(v_product->>'description', '')),
        annual_fee = case
          when coalesce((v_product->>'isFeeExempt')::boolean, false) then 0
          else v_fee
        end,
        has_voting_rights = coalesce((v_product->>'hasVotingRights')::boolean, false),
        can_self_book_aircraft = coalesce((v_product->>'canSelfBookAircraft')::boolean, false),
        is_fee_exempt = coalesce((v_product->>'isFeeExempt')::boolean, false),
        is_active = coalesce((v_product->>'isActive')::boolean, false),
        sort_order = coalesce((v_product->>'sortOrder')::integer, v_saved + 1),
        xero_item_code = nullif(btrim(coalesce(v_product->>'xeroItemCode', '')), ''),
        xero_account_code = nullif(upper(btrim(coalesce(v_product->>'xeroAccountCode', ''))), ''),
        updated_at = now()
      where id = v_id;
    else
      insert into public.membership_classes (
        code, name, description, annual_fee, has_voting_rights,
        can_self_book_aircraft, is_fee_exempt, is_active, sort_order,
        xero_item_code, xero_account_code
      ) values (
        v_code,
        v_name,
        btrim(coalesce(v_product->>'description', '')),
        case when coalesce((v_product->>'isFeeExempt')::boolean, false) then 0 else v_fee end,
        coalesce((v_product->>'hasVotingRights')::boolean, false),
        coalesce((v_product->>'canSelfBookAircraft')::boolean, false),
        coalesce((v_product->>'isFeeExempt')::boolean, false),
        coalesce((v_product->>'isActive')::boolean, false),
        coalesce((v_product->>'sortOrder')::integer, v_saved + 1),
        nullif(btrim(coalesce(v_product->>'xeroItemCode', '')), ''),
        nullif(upper(btrim(coalesce(v_product->>'xeroAccountCode', ''))), '')
      );
    end if;
    v_saved := v_saved + 1;
  end loop;

  return v_saved;
end;
$$;

revoke all on function public.save_membership_products(jsonb) from public, anon;
grant execute on function public.save_membership_products(jsonb) to authenticated, service_role;

