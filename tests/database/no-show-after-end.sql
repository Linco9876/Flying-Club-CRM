begin;
create temp table no_show_fixture as select * from public.bookings where false;
create trigger no_show_guard before insert or update on no_show_fixture
for each row execute function private.enforce_no_show_after_booking_end();
do $$
declare b bookings; r booking_cancellation_reasons; blocked boolean; actor text;
begin
  select * into strict b from bookings limit 1;
  b.id:=gen_random_uuid(); b.status:='confirmed'; b.deleted_at:=null;
  b.cancellation_reason_id:=null; b.cancellation_fee_type:=null;
  b.start_time:=clock_timestamp()-interval '30 minutes'; b.end_time:=clock_timestamp()+interval '30 minutes';
  insert into no_show_fixture select b.*;
  foreach actor in array array['aal1','aal2'] loop
    perform set_config('request.jwt.claims',jsonb_build_object('sub','f0b05234-4be9-4791-86be-25a288fb54c3','role','authenticated','aal',actor)::text,true);
    blocked:=false;
    begin update no_show_fixture set status='no-show'; exception when sqlstate '22023' then blocked:=true; end;
    if not blocked then raise exception 'Early no-show allowed for %',actor; end if;
  end loop;
  blocked:=false;
  begin update no_show_fixture set status='no-show',end_time=clock_timestamp()-interval '1 second'; exception when sqlstate '22023' then blocked:=true; end;
  if not blocked then raise exception 'End-time edit bypassed guard'; end if;
  blocked:=false;
  begin update no_show_fixture set cancellation_fee_type='no_show'; exception when sqlstate '22023' then blocked:=true; end;
  if not blocked then raise exception 'Fee type bypassed guard'; end if;
  select * into strict r from booking_cancellation_reasons where fee_type='no_show' limit 1;
  blocked:=false;
  begin update no_show_fixture set deleted_at=clock_timestamp(),cancellation_reason_id=r.id; exception when sqlstate '22023' then blocked:=true; end;
  if not blocked then raise exception 'Reason bypassed guard'; end if;
  blocked:=false;
  begin perform private.calculate_booking_cancellation_fee(b,r,clock_timestamp()); exception when sqlstate '22023' then blocked:=true; end;
  if not blocked then raise exception 'Preview allowed early no-show'; end if;
  update no_show_fixture set status='cancelled'; -- Ordinary cancellation remains allowed.
  update no_show_fixture set status='confirmed';
  b.id:=gen_random_uuid(); b.start_time:=clock_timestamp()-interval '2 hours'; b.end_time:=clock_timestamp()-interval '1 hour';
  insert into no_show_fixture select b.*;
  blocked:=false;
  begin update no_show_fixture set status='no-show'; exception when sqlstate '22023' then blocked:=true; end;
  if not blocked or exists(select 1 from no_show_fixture where status='no-show') then raise exception 'Mixed ended/future batch was not atomic'; end if;
  update no_show_fixture set status='no-show' where id=b.id;
  if not exists(select 1 from no_show_fixture where id=b.id and status='no-show') then raise exception 'Ended booking could not be marked'; end if;
  b.id:=gen_random_uuid(); b.status:='no-show'; b.end_time:=clock_timestamp()+interval '1 hour';
  blocked:=false;
  begin insert into no_show_fixture select b.*; exception when sqlstate '22023' then blocked:=true; end;
  if not blocked then raise exception 'Insert bypassed no-show guard'; end if;
end $$;
select 'PASS: future/ongoing blocked; ended allowed; kiosk/admin, reason/fee/status, end-time edits, inserts and batch rollback' result;
rollback;
