
begin;
do $test$
declare member uuid; b public.users; s public.students;
begin
 select u.id into strict member from public.users u join public.students st on st.id=u.id where u.role='student' limit 1;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',member,'role','authenticated','aal','aal1')::text,true);
 update public.users set emergency_contact_name='Test Contact',emergency_contact_phone='0400000000',emergency_contact_relationship='Wife',date_of_birth='1990-02-03' where id=member;
 select * into s from public.students where id=member;
 if s.emergency_contact_name<>'Test Contact' or s.emergency_contact_relationship<>'Wife' or s.date_of_birth<>'1990-02-03'::date then raise exception 'Account change not mirrored'; end if;
 update public.users set emergency_contact_name=null,emergency_contact_phone=null,emergency_contact_relationship=null,date_of_birth=null where id=member;
 select * into b from public.users where id=member;
 select * into s from public.students where id=member;
 if b.emergency_contact_updated_at is null or b.birthdate_updated_at is null or s.emergency_contact_name is not null or s.date_of_birth is not null then raise exception 'Clear not mirrored or marked'; end if;
 update public.students set emergency_contact_name='Stale Name',emergency_contact_phone='111',emergency_contact_relationship='Parent',date_of_birth='1980-01-01' where id=member;
 select * into s from public.students where id=member;
 if s.emergency_contact_name is not null or s.emergency_contact_phone is not null or s.emergency_contact_relationship is not null or s.date_of_birth is not null then raise exception 'Stale student write resurrected values'; end if;
 update public.users set phone=null,mobile_phone='0400123456' where id=member;
 perform public.save_my_welcome_setup('{"emergency_contact_name":"Welcome Contact","emergency_contact_phone":"222","emergency_contact_relationship":"Partner"}'::jsonb,'{"intentions":["club"],"step":0}'::jsonb,false);
 select * into b from public.users where id=member;
 if b.phone is not null then raise exception 'Welcome resurrected primary phone from mobile'; end if;
 select * into s from public.students where id=member;
 if s.emergency_contact_name<>'Welcome Contact' or s.emergency_contact_relationship<>'Partner' or s.date_of_birth is not null then raise exception 'Welcome save mismatch'; end if;
end $test$;
select 'PASS: self-service edits and welcome setup mirror atomically; clears persist; stale student writes cannot restore details' result;
rollback;

