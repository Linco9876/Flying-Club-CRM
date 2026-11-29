begin;
do $$
declare source_id uuid:=gen_random_uuid(); target_id uuid:=gen_random_uuid(); plain_id uuid:=gen_random_uuid(); admin_id uuid;
begin
 select u.id into admin_id from public.users u join public.user_roles r on r.user_id=u.id where u.role='admin' and r.role='admin' limit 1;
 perform set_config('request.jwt.claim.sub',admin_id::text,true);
 perform set_config('request.jwt.claim.role','authenticated',true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',admin_id,'role','authenticated','aal','aal2')::text,true);
 execute 'set local role authenticated';
 insert into public.aircraft(id,registration,make,model,type,status,total_hours)
 values(source_id,'TEST-SRC','Test','Test','single-engine','serviceable',100);
 insert into public.maintenance_milestones(aircraft_id,title,type,due_condition,due_value,interval_hours,interval_months,next_due_hours,next_due_date,last_completed_date,last_completed_tach,notes)
 values
 (source_id,'Hours check','hours','hours','',50,0,200,null,current_date-30,100,'Do not copy'),
 (source_id,'Calendar check','calendar','date','',0,12,null,current_date+40,current_date-30,100,'Do not copy'),
 (source_id,'Combined check','both','both','',100,12,250,current_date+40,current_date-30,100,'Do not copy');
 insert into public.aircraft(id,registration,make,model,type,status,total_hours,duplicated_from_aircraft_id)
 values(target_id,'TEST-COPY','Test','Test','single-engine','serviceable',0,source_id);
 if (select count(*) from public.maintenance_milestones where aircraft_id=target_id)<>3 then raise exception 'Missing copied types'; end if;
 if exists(select 1 from public.maintenance_milestones where aircraft_id=target_id and
  (not scheduling_pending or next_due_hours is not null or next_due_date is not null or due_value<>'' or last_completed_date is not null or last_completed_tach is not null or completed_at is not null or completed_by is not null or completion_notes is not null or notes is not null))
 then raise exception 'Copied operational data'; end if;
 if exists(select 1 from public.maintenance_milestones a join public.maintenance_milestones b on a.title=b.title where a.aircraft_id=source_id and b.aircraft_id=target_id and (a.type<>b.type or a.interval_hours<>b.interval_hours or a.interval_months<>b.interval_months))
 then raise exception 'Check definition changed'; end if;
 update public.aircraft set make='Updated' where id=target_id;
 if (select count(*) from public.maintenance_milestones where aircraft_id=target_id)<>3 then raise exception 'Editing copied checks twice'; end if;
 insert into public.aircraft(id,registration,make,model,type,status,total_hours)
 values(plain_id,'TEST-NEW','Test','Test','single-engine','serviceable',0);
 if exists(select 1 from public.maintenance_milestones where aircraft_id=plain_id) then raise exception 'Normal creation copied checks'; end if;
end $$;
rollback;
