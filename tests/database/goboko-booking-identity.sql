\set ON_ERROR_STOP on
begin;
create schema private;
create table public.users(id uuid primary key);
create table public.bookings(id uuid primary key default gen_random_uuid(),student_id uuid);
create table public.training_records(id uuid primary key default gen_random_uuid());
\ir ../../supabase/migrations/20261015090000_goboko_booking_import_identity.sql
do $$
declare pilot uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); booking uuid; blocked boolean;
begin
 insert into users values(pilot),(other);
 insert into goboko_booking_imports(goboko_booking_id,student_id,source_filename,source_data) values(123,pilot,'test','{}');
 insert into bookings(student_id,goboko_booking_id) values(pilot,123) returning id into booking;
 if (select booking_id from goboko_booking_imports where goboko_booking_id=123)<>booking then raise exception 'Link missing'; end if;
 blocked:=false;
 begin insert into bookings(student_id,goboko_booking_id) values(pilot,123);
 exception when unique_violation then blocked:=true; end;
 if not blocked then raise exception 'Duplicate booking accepted'; end if;
 blocked:=false;
 begin update bookings set student_id=other where id=booking;
 exception when others then if sqlerrm not like 'Goboko booking belongs%' then raise; end if; blocked:=true; end;
 if not blocked then raise exception 'Wrong pilot accepted'; end if;
 blocked:=false;
 begin update bookings set goboko_booking_id=null where id=booking;
 exception when others then if sqlerrm not like 'A linked Goboko%' then raise; end if; blocked:=true; end;
 if not blocked then raise exception 'Identity erased'; end if;
end $$;
rollback;
\echo Goboko identity regression passed.
