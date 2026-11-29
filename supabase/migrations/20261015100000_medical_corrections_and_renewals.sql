-- Correction and renewal are distinct, audited actions. Verification is separate
-- from the existing self-service medical eligibility rules.
alter table public.member_medicals add column review_state text not null default 'not_required' check(review_state in ('not_required','pending','approved','changes_requested'));
alter table public.member_medicals add column review_note text;
alter table public.member_medicals add column supersedes_id uuid references public.member_medicals(id);
create table private.medical_save_requests(user_id uuid not null references public.users(id) on delete cascade, request_id uuid not null, payload jsonb not null, result jsonb not null, primary key(user_id,request_id));
revoke all on private.medical_save_requests from public,anon,authenticated;
-- Existing unverified documents join the review queue without changing validity.
with before_rows as (select * from public.member_medicals), changed as (
 update public.member_medicals m set review_state=case when m.verified_at is not null then 'approved' when m.document_id is not null then 'pending' else 'not_required' end
 from before_rows b where m.id=b.id and (m.verified_at is not null or m.document_id is not null)
 returning m.*,to_jsonb(b) before_record
)
insert into public.member_medical_audit(medical_id,user_id,action,before_record,after_record)
select id,user_id,'review_status_initialised',before_record,to_jsonb(changed)-'before_record' from changed;
create or replace function public.save_member_medical(p_record jsonb) returns public.member_medicals
language plpgsql security definer set search_path=public,private as $$
declare
 r public.member_medicals%rowtype; before_r public.member_medicals%rowtype; d jsonb;
 v_id uuid:=coalesce(nullif(p_record->>'id','')::uuid,gen_random_uuid());
 v_user uuid:=(p_record->>'user_id')::uuid;
 v_staff boolean:=public.current_user_has_staff_role() and auth.jwt()->>'aal'='aal2';
 v_status text:=coalesce(p_record->>'status','active');
 v_dob date; v_birthday date; v_expiry date:=nullif(p_record->>'expires_on','')::date; v_mode text; v_age integer;
 req uuid:=nullif(p_record->>'request_id','')::uuid;
 replacement uuid:=nullif(p_record->>'replaces_id','')::uuid;
 prior public.member_medicals%rowtype; cached jsonb; request_payload jsonb;
 prior_snapshot jsonb;
 review_action text:=nullif(p_record->>'review_action','');
begin
 if v_status in ('pending','verified','legacy') then v_status:='active'; end if;
 if auth.uid() is null or not coalesce(v_staff or (v_user=auth.uid() and public.current_user_has_full_portal_access()),false) then raise exception 'Medical record access denied'; end if;
 perform pg_advisory_xact_lock(hashtextextended('medical:'||v_user::text,0));
 if req is not null then
   select payload,result into request_payload,cached from private.medical_save_requests where user_id=v_user and request_id=req;
   if found then
     if request_payload is distinct from p_record then raise exception 'This save was already used. Reopen the medical before making another change.'; end if;
     return jsonb_populate_record(null::public.member_medicals,cached);
   end if;
 end if;
 select * into before_r from public.member_medicals where id=v_id for update;
 if found and before_r.user_id<>v_user then raise exception 'Medical owner cannot change'; end if;
 if before_r.id is not null and nullif(p_record->>'updated_at','')::timestamptz is distinct from before_r.updated_at then raise exception 'Medical changed since it was opened. Refresh before saving.'; end if;
 if review_action is not null then
   if not coalesce(v_staff,false) or before_r.id is null or before_r.status not in ('active','verified','pending','legacy') then raise exception 'Only authorised staff can review a current medical'; end if;
   if review_action not in ('approve','request_correction') then raise exception 'Unknown review action'; end if;
   if review_action='request_correction' and nullif(btrim(p_record->>'review_note'),'') is null then raise exception 'Explain what needs correcting'; end if;
   update public.member_medicals set review_state=case when review_action='approve' then 'approved' else 'changes_requested' end,
     review_note=nullif(btrim(p_record->>'review_note'),''),
     verified_at=case when review_action='approve' then now() else null end,
     verified_by=case when review_action='approve' then auth.uid() else null end,updated_at=clock_timestamp()
   where id=v_id returning * into r;
   insert into public.member_medical_audit(medical_id,user_id,actor_id,action,before_record,after_record)
   values(r.id,r.user_id,auth.uid(),review_action,to_jsonb(before_r),to_jsonb(r));
   if req is not null then insert into private.medical_save_requests values(v_user,req,p_record,to_jsonb(r)); end if;
   return r;
 end if;
 if not coalesce(v_staff,false) and (v_status not in ('active','withdrawn') or before_r.status in ('suspended','superseded')) then raise exception 'Only authorised staff can change restricted or archived medicals'; end if;
 select t into d from public.training_syllabus_settings s,lateral jsonb_array_elements(s.medical_types) t where t->>'id'=p_record->>'type_id' limit 1;
 if d is null and before_r.id is null then raise exception 'Choose a configured medical type'; end if;
 if d is not null and coalesce((d->>'isActive')::boolean,true)=false and before_r.id is null then raise exception 'Medical type is inactive'; end if;
 if nullif(p_record->>'document_id','') is not null and not exists(select 1 from public.student_documents where id=(p_record->>'document_id')::uuid and student_id=v_user) then raise exception 'Evidence must belong to this member'; end if;
 v_mode:=coalesce(d->>'validityMode',before_r.validity_mode);
 v_age:=case when v_mode='until_age' then coalesce((d->>'validUntilAge')::integer,before_r.valid_until_age) else null end;
 if v_status='active' then
   if v_mode='until_age' then
     select coalesce(s.date_of_birth,u.date_of_birth) into v_dob from public.users u left join public.students s on s.id=u.id where u.id=v_user;
     if v_dob is null or v_age is null then raise exception 'Add a date of birth before saving this age-limited medical'; end if;
     v_birthday:=make_date(extract(year from v_dob)::int+v_age,extract(month from v_dob)::int,1)+(extract(day from v_dob)::int-1);
     if (now() at time zone 'Australia/Sydney')::date<v_birthday then v_expiry:=v_birthday;
     elsif nullif(p_record->>'document_id','') is null then raise exception 'A supporting document and expiry date are required from age %',v_age; end if;
   end if;
   if v_expiry is null then raise exception 'Enter the medical expiry date'; end if;
 end if;
 if v_status in ('suspended','withdrawn','superseded') and nullif(btrim(p_record->>'restrictions'),'') is null then raise exception 'Enter a reason for the status change'; end if;
 if replacement is not null then
   if before_r.id is not null then raise exception 'A renewal must be a new record'; end if;
   select * into prior from public.member_medicals where id=replacement for update;
   prior_snapshot:=to_jsonb(prior);
   if prior.id is null or prior.user_id<>v_user or prior.type_id is distinct from coalesce(d->>'id',before_r.type_id)
     or prior.status not in ('active','verified','pending','legacy') then raise exception 'The medical being renewed is no longer current. Refresh and try again.'; end if;
   if nullif(p_record->>'replaces_updated_at','')::timestamptz is distinct from prior.updated_at then raise exception 'The medical being renewed has changed. Refresh and try again.'; end if;
   if v_status<>'active' then raise exception 'A replacement must be current'; end if;
   if v_expiry is not distinct from prior.expires_on then raise exception 'The expiry is unchanged. Use Correct details to update the existing medical.'; end if;
 end if;
 if v_status in ('active','verified','pending','legacy') and (before_r.id is null or before_r.type_id is distinct from coalesce(d->>'id',before_r.type_id) or before_r.status in ('superseded','withdrawn')) then
   if exists(select 1 from public.member_medicals where user_id=v_user and type_id is not distinct from coalesce(d->>'id',before_r.type_id)
     and status in ('active','verified','pending','legacy','suspended') and id<>v_id and (replacement is null or id<>replacement)) then
     raise exception 'A current medical of this type already exists. Use Correct details or Renew medical on the existing record.';
   end if;
 end if;
 insert into public.member_medicals(id,user_id,type_id,medical_type,issued_on,expires_on,review_due_on,validity_mode,valid_until_age,accepted_operations,status,restrictions,document_id,verified_at,verified_by)
 values(v_id,v_user,coalesce(d->>'id',before_r.type_id),coalesce(d->>'name',before_r.medical_type),before_r.issued_on,v_expiry,before_r.review_due_on,
 v_mode,v_age,
 case when coalesce(v_staff,false) and p_record ? 'accepted_operations' then array(select jsonb_array_elements_text(p_record->'accepted_operations')) else coalesce((select array_agg(value) from jsonb_array_elements_text(d->'acceptedOperations')),case when d is null then before_r.accepted_operations else private.medical_operation_defaults(d->>'name') end) end,
 v_status,nullif(btrim(p_record->>'restrictions'),''),nullif(p_record->>'document_id','')::uuid,before_r.verified_at,before_r.verified_by)
 on conflict(id) do update set type_id=excluded.type_id,medical_type=excluded.medical_type,issued_on=excluded.issued_on,expires_on=excluded.expires_on,review_due_on=excluded.review_due_on,
 validity_mode=excluded.validity_mode,valid_until_age=excluded.valid_until_age,accepted_operations=excluded.accepted_operations,status=excluded.status,restrictions=excluded.restrictions,document_id=excluded.document_id,
 verified_at=null,verified_by=null,updated_at=clock_timestamp() returning * into r;
 update public.member_medicals set review_state=case when document_id is null and validity_mode='until_age' then 'not_required' else 'pending' end,
   review_note=null,verified_at=null,verified_by=null,supersedes_id=coalesce(replacement,supersedes_id)
 where id=r.id returning * into r;
 if replacement is not null then
   update public.member_medicals set status='superseded',updated_at=clock_timestamp() where id=replacement returning * into prior;
   insert into public.member_medical_audit(medical_id,user_id,actor_id,action,before_record,after_record)
   values(prior.id,v_user,auth.uid(),'replaced_by_renewal',prior_snapshot,to_jsonb(prior)||jsonb_build_object('replacement_id',r.id));
 end if;
 insert into public.member_medical_audit(medical_id,user_id,actor_id,action,before_record,after_record) values(r.id,r.user_id,auth.uid(),case when before_r.id is null then 'created' else 'updated' end,case when before_r.id is not null then to_jsonb(before_r) end,to_jsonb(r));
 if req is not null then insert into private.medical_save_requests values(v_user,req,p_record,to_jsonb(r)); end if;
 return r;
end $$;

revoke all on function public.save_member_medical(jsonb) from public,anon;
grant execute on function public.save_member_medical(jsonb) to authenticated,service_role;

create or replace function private.capture_legacy_medical() returns trigger
language plpgsql security definer set search_path=public,private as $$
declare d jsonb; r public.member_medicals%rowtype;
begin
 -- Retired scalar profile fields must not create another medical on profile saves.
 if exists(select 1 from public.member_medicals where user_id=new.id) then return new; end if;
 if tg_op='UPDATE' and new.medical_type is not distinct from old.medical_type and new.medical_expiry is not distinct from old.medical_expiry then return new; end if;
 -- Older profile submissions remain self-service; normal expiry/evidence checks apply.
 if nullif(btrim(new.medical_type),'') is null and new.medical_expiry is null then return new; end if;
 select t into d from public.training_syllabus_settings s, lateral jsonb_array_elements(s.medical_types) t
 where lower(t->>'name')=lower(btrim(new.medical_type)) limit 1;
 insert into public.member_medicals(user_id,type_id,medical_type,expires_on,validity_mode,valid_until_age,accepted_operations,status,legacy_snapshot)
 values(new.id,d->>'id',coalesce(nullif(btrim(new.medical_type),''),'Unspecified medical (imported)'),new.medical_expiry,
 coalesce(d->>'validityMode',case when new.medical_type ~* '(self[- ]?declar|medical declaration)' then 'until_age' else 'expiry_date' end),
 case when d->>'validityMode'='until_age' then (d->>'validUntilAge')::integer when d is null and new.medical_type ~* '(self[- ]?declar|medical declaration)' then 75 else null end,
 coalesce((select array_agg(value) from jsonb_array_elements_text(d->'acceptedOperations')),private.medical_operation_defaults(new.medical_type)),
 'active',jsonb_build_object('medical_type',new.medical_type,'medical_expiry',new.medical_expiry,'imported_at',now())) returning * into r;
 insert into public.member_medical_audit(medical_id,user_id,actor_id,action,after_record) values(r.id,r.user_id,auth.uid(),'legacy_profile_submission',to_jsonb(r));
 return new;
end $$;
revoke all on function private.capture_legacy_medical() from public,anon,authenticated;

update private.function_permission_manifest set rationale='Owner corrects or renews medicals with serialised duplicate prevention and retry protection. AAL2 staff review evidence and manage restrictions. Verification is cleared on edits and every version is audited.',reviewed_at=current_date where signature='public.save_member_medical(p_record jsonb)';
select private.assert_function_permission_manifest();
