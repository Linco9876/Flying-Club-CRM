-- Canonical Goboko identities retained before and after historical booking import.
create table public.goboko_booking_imports (
  goboko_booking_id bigint primary key check (goboko_booking_id > 0),
  student_id uuid not null references public.users(id),
  booking_id uuid unique references public.bookings(id),
  source_filename text not null,
  source_data jsonb not null,
  imported_by uuid references public.users(id),
  created_at timestamptz not null default now()
);
alter table public.goboko_booking_imports enable row level security;
revoke all on public.goboko_booking_imports from public, anon, authenticated;
grant all on public.goboko_booking_imports to service_role;

alter table public.bookings add column goboko_booking_id bigint unique
  references public.goboko_booking_imports(goboko_booking_id);
alter table public.training_records add column goboko_booking_id bigint
  references public.goboko_booking_imports(goboko_booking_id);
create index training_records_goboko_booking_idx on public.training_records(goboko_booking_id)
where goboko_booking_id is not null;

create or replace function private.bind_goboko_booking_identity()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare source public.goboko_booking_imports%rowtype;
begin
  if tg_op='UPDATE' and old.goboko_booking_id is not null
     and new.goboko_booking_id is distinct from old.goboko_booking_id then
    raise exception 'A linked Goboko booking identity cannot be replaced';
  end if;
  if new.goboko_booking_id is null then return new; end if;
  select * into strict source from public.goboko_booking_imports
  where goboko_booking_id=new.goboko_booking_id for update;
  if source.student_id is distinct from new.student_id then
    raise exception 'Goboko booking belongs to a different pilot';
  end if;
  if source.booking_id is not null and source.booking_id<>new.id then
    raise exception 'Goboko booking % is already linked to portal booking %',new.goboko_booking_id,source.booking_id;
  end if;
  update public.goboko_booking_imports set booking_id=new.id
  where goboko_booking_id=new.goboko_booking_id and booking_id is null;
  return new;
end $$;
revoke all on function private.bind_goboko_booking_identity() from public,anon,authenticated;
create trigger bind_goboko_booking_identity after insert or update of goboko_booking_id,student_id
on public.bookings for each row execute function private.bind_goboko_booking_identity();
comment on table public.goboko_booking_imports is
'Goboko deduplication register. Future importers must look up/upsert by goboko_booking_id, reuse booking_id, and populate bookings.goboko_booking_id. Null booking_id means only historical evidence is imported, not a portal booking.';

