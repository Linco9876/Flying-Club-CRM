-- Issue the endorsement for course-linked and standalone successful XC tests.
create or replace function private.issue_xc_review_endorsement()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if new.review_type <> 'raaus_cross_country_flight_test' or new.status <> 'completed' then
    return new;
  end if;
  if new.completion_date is null then
    raise exception 'Completion date is required to issue the Cross Country endorsement';
  end if;
  perform 1 from public.students where id = new.candidate_id for update;
  if not exists (
    select 1 from public.endorsements
    where student_id = new.candidate_id
      and lower(btrim(type)) = 'cross country' and is_active
      and (expiry_date is null or expiry_date >= new.completion_date)
  ) then
    insert into public.endorsements
      (student_id, type, date_obtained, expiry_date, instructor_id, is_active)
    values (new.candidate_id, 'Cross Country', new.completion_date, null,
            new.reviewer_user_id, true);
  end if;
  return new;
end;
$$;
revoke all on function private.issue_xc_review_endorsement() from public, anon, authenticated;
drop trigger if exists issue_xc_review_endorsement on public.flight_review_records;
create trigger issue_xc_review_endorsement
after insert or update of status on public.flight_review_records
for each row execute function private.issue_xc_review_endorsement();

-- Retain submitted test evidence unchanged while reconciling missing endorsements.
do $$
declare r record;
begin
  for r in
    select candidate_id, completion_date, reviewer_user_id
    from public.flight_review_records
    where review_type = 'raaus_cross_country_flight_test'
      and status = 'completed' and completion_date is not null
    order by candidate_id, completion_date, created_at, id
  loop
    perform 1 from public.students where id = r.candidate_id for update;
    insert into public.endorsements
      (student_id, type, date_obtained, expiry_date, instructor_id, is_active)
    select r.candidate_id, 'Cross Country', r.completion_date, null, r.reviewer_user_id, true
    where not exists (
      select 1 from public.endorsements
      where student_id = r.candidate_id
        and lower(btrim(type)) = 'cross country' and is_active
        and (expiry_date is null or expiry_date >= r.completion_date)
    );
  end loop;
end;
$$;

