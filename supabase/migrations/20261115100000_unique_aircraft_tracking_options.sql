create unique index aircraft_unique_xero_tracking_option
on public.aircraft (coalesce(xero_tenant_id,''), coalesce(xero_tracking_category_id,''), xero_tracking_option_id)
where xero_tracking_option_id is not null;

create or replace function public.prevent_shared_aircraft_tracking_option()
returns trigger language plpgsql security definer set search_path=public as $$
declare existing_registration text;
begin
 if new.xero_tracking_option_id is null then return new; end if;
 select registration into existing_registration from public.aircraft
 where id<>new.id
   and xero_tenant_id is not distinct from new.xero_tenant_id
   and xero_tracking_category_id is not distinct from new.xero_tracking_category_id
   and xero_tracking_option_id=new.xero_tracking_option_id
 limit 1;
 if found then
   raise exception 'Xero tracking option "%" is already linked to %. Choose a different option to avoid assigning income to the wrong aircraft.',
     coalesce(new.xero_tracking_option_name,new.xero_tracking_option_id),existing_registration;
 end if;
 return new;
end $$;
revoke all on function public.prevent_shared_aircraft_tracking_option() from public,anon,authenticated;
create trigger zz_prevent_shared_aircraft_tracking_option
before insert or update of xero_tenant_id,xero_tracking_category_id,xero_tracking_option_id on public.aircraft
for each row execute function public.prevent_shared_aircraft_tracking_option();
