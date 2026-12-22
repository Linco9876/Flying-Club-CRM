-- Exercise the production triggers in a disposable database.
\set ON_ERROR_STOP on
\ir manual-flight-invoice-approval.sql

alter table public.flight_logs add column invoice_rate_type_id uuid;

alter table public.bookings
  add column aircraft_id uuid,
  add column instructor_id uuid,
  add column external_instructor_name text,
  add column supervising_instructor_id uuid,
  add column start_time timestamptz,
  add column end_time timestamptz,
  add column student_id uuid,
  add column is_guest_booking boolean,
  add column guest_name text,
  add column casual_contact_id uuid,
  add column flight_type_id uuid,
  add column payment_type text,
  add column private_aircraft_registration text,
  add column private_aircraft_type text,
  add column notes text;

\ir ../../supabase/migrations/20261217000000_manual_flight_invoice_approval.sql
\ir ../../supabase/migrations/20261218012100_guard_flight_overpayment_corrections.sql
\ir ../../supabase/migrations/20261221021438_allow_named_contact_flight_invoice_credit.sql
\ir ../../supabase/migrations/20261221035637_guard_staged_flight_invoice_edits.sql
\ir ../../supabase/migrations/20261222080000_review_price_affecting_flight_changes.sql

do $$
declare
  flight_id uuid := gen_random_uuid();
  booking_id uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  token uuid := gen_random_uuid();
  proposed jsonb;
  review manual_flight_invoice_reviews;
  flight_edit text;
  booking_edit text;
begin
  insert into users values(admin_id,'admin',true);
  insert into bookings(id,start_time,end_time,aircraft_id,instructor_id)
  values(booking_id,'2026-12-22 07:00+11','2026-12-22 10:45+11',gen_random_uuid(),gen_random_uuid());
  insert into flight_logs(id,booking_id,start_time,end_time,start_tach,end_tach,flight_duration,dual_time,solo_time)
  values(flight_id,booking_id,'2026-12-22 07:00+11','2026-12-22 10:45+11',100.4,101.4,1,0.5,0.5);

  select jsonb_build_object('basis',private.manual_flight_invoice_basis(f),
    'bookingBasis',private.manual_flight_invoice_booking_basis(b),'mode','prepaid','totalCents',31600)
  into proposed from flight_logs f join bookings b on b.id=f.booking_id where f.id=flight_id;
  update bookings set end_time='2026-12-22 10:00+11' where id=booking_id;
  begin
    perform claim_manual_flight_invoice_review(flight_id,admin_id,token,'approve',proposed);
    raise exception 'A quote using the old booking schedule was approved';
  exception when raise_exception then
    if sqlerrm not like 'The linked booking changed after the preview.%' then raise; end if;
  end;

  update bookings set end_time='2026-12-22 10:45+11' where id=booking_id;
  perform claim_manual_flight_invoice_review(flight_id,admin_id,token,'approve',proposed);
  update manual_flight_invoice_reviews
  set status='invoiced',xero_invoice_id=gen_random_uuid()::text,xero_amount_due_cents=0,
      xero_invoice_status='PAID',operation_token=null,operation_started_at=null
  where flight_log_id=flight_id;

  update bookings set notes='Administrative note' where id=booking_id;
  update flight_logs set end_time='2026-12-22 10:00+11',start_time='2026-12-22 07:15+11',
      start_tach=102.3,end_tach=103.3,comments='Administrative note' where id=flight_id;
  select * into review from manual_flight_invoice_reviews where flight_log_id=flight_id;
  if review.status<>'invoiced' or review.xero_amount_due_cents<>0 or review.xero_invoice_status<>'PAID' or
     (review.quote->'basis') is distinct from (select private.manual_flight_invoice_basis(f) from flight_logs f where id=flight_id) or
     exists(select from manual_flight_invoice_events where flight_log_id=flight_id and action like '%charge_changed') then
    raise exception 'Price-neutral edits affected the invoice or left the quote stale';
  end if;

  foreach flight_edit in array array[
    'flight_duration=1.2, solo_time=0.7',
    'dual_time=0.8, solo_time=0.2',
    'aircraft_id=gen_random_uuid()',
    'instructor_id=gen_random_uuid()',
    'external_instructor_name=''Instructor fixture''',
    'start_time=''2026-12-23 07:15+11''',
    'end_tach=103.5',
    'passengers=2',
    'invoice_rate_type_id=gen_random_uuid()',
    'payment_type=''PAYG'''
  ] loop
    begin
      execute 'update flight_logs set '||flight_edit||' where id=$1' using flight_id;
      if not exists(select from manual_flight_invoice_reviews where flight_log_id=flight_id
        and status='correction_required' and xero_amount_due_cents=0 and xero_invoice_status='PAID') then
        raise exception 'Did not hold the changed charge for review: %',flight_edit;
      end if;
      raise exception using errcode='ZX001',message='rollback fixture case';
    exception when sqlstate 'ZX001' then null;
    end;
  end loop;

  foreach booking_edit in array array[
    'aircraft_id=gen_random_uuid()',
    'instructor_id=gen_random_uuid()',
    'start_time=''2026-12-22 07:15+11''',
    'end_time=''2026-12-22 10:00+11'''
  ] loop
    begin
      execute 'update bookings set '||booking_edit||' where id=$1' using booking_id;
      if not exists(select from manual_flight_invoice_reviews where flight_log_id=flight_id
         and status='correction_required' and quote->>'bookingChangeRequiresReview'='true'
         and xero_amount_due_cents=0 and xero_invoice_status='PAID') or
         not exists(select from manual_flight_invoice_events where flight_log_id=flight_id and action='booking_charge_changed') then
        raise exception 'Booking edit was not audited and held for review: %',booking_edit;
      end if;

      select jsonb_build_object('basis',private.manual_flight_invoice_basis(f),
        'bookingBasis',private.manual_flight_invoice_booking_basis(b),'mode','prepaid','totalCents',31600)
      into proposed from flight_logs f join bookings b on b.id=f.booking_id where f.id=flight_id;
      begin
        perform claim_manual_flight_invoice_review(flight_id,admin_id,token,'edit-in-place',proposed);
        raise exception 'An in-place edit bypassed the booking review';
      exception when raise_exception then
        if sqlerrm not like 'Review the charge against the updated booking%' then raise; end if;
      end;
      perform claim_manual_flight_invoice_review(flight_id,admin_id,token,'resolve',proposed);
      begin
        update bookings set instructor_id=gen_random_uuid() where id=booking_id;
        raise exception 'A booking changed during invoice reconciliation';
      exception when raise_exception then
        if sqlerrm not like 'An invoice action is in progress.%' then raise; end if;
      end;
      raise exception using errcode='ZX001',message='rollback fixture case';
    exception when sqlstate 'ZX001' then null;
    end;
  end loop;
end
$$;

select 'PASS: pricing changes require review, administrative edits retain settlement, and a moved booking invalidates a stale preview' as result;
