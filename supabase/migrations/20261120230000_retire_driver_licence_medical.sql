-- User-authorised category correction; preserve record identity and all evidence.
SELECT set_config('request.jwt.claims','{"sub":"f0b05234-4be9-4791-86be-25a288fb54c3","role":"authenticated","aal":"aal2"}',true);
DO $migration$
DECLARE prior public.member_medicals%rowtype; revised public.member_medicals%rowtype;
 dob date; birthday date; definition jsonb; rules jsonb; original_default text; item record;
BEGIN
 FOR prior IN SELECT * FROM public.member_medicals
   WHERE medical_type ILIKE '%driver%licen%medical%' OR type_id='driver-licence-medical' FOR UPDATE
 LOOP
   IF EXISTS(SELECT 1 FROM member_medicals WHERE user_id=prior.user_id AND id<>prior.id
     AND type_id='raaus-medical-declaration' AND status NOT IN ('superseded','withdrawn')) THEN
     RAISE EXCEPTION 'Existing declaration requires manual consolidation for %',prior.user_id;
   END IF;
   SELECT coalesce(s.date_of_birth,u.date_of_birth) INTO dob FROM users u LEFT JOIN students s ON s.id=u.id WHERE u.id=prior.user_id;
   birthday := (dob + interval '75 years')::date;
   UPDATE member_medicals SET type_id='raaus-medical-declaration',medical_type='RAAus Medical Declaration',
     validity_mode='until_age',valid_until_age=75,accepted_operations=ARRAY['raaus_pilot'],
     expires_on=CASE WHEN birthday>CURRENT_DATE THEN birthday ELSE expires_on END,
     review_state=CASE WHEN document_id IS NULL AND birthday>CURRENT_DATE AND review_state<>'changes_requested' THEN 'not_required' ELSE review_state END,
     updated_at=clock_timestamp()
   WHERE id=prior.id RETURNING * INTO revised;
   INSERT INTO member_medical_audit(medical_id,user_id,actor_id,action,before_record,after_record)
   VALUES(prior.id,prior.user_id,auth.uid(),'type_corrected_to_raaus_declaration',to_jsonb(prior),to_jsonb(revised));
 END LOOP;
 UPDATE students SET medical_type='RAAus Medical Declaration',medical_expiry=(SELECT expires_on FROM member_medicals m WHERE m.user_id=students.id AND m.type_id='raaus-medical-declaration' ORDER BY m.updated_at DESC LIMIT 1),updated_at=now()
 WHERE medical_type ILIKE '%driver%licen%medical%';

 FOR item IN SELECT * FROM training_syllabus_settings LOOP
   SELECT coalesce(jsonb_agg(t ORDER BY ord),'[]') INTO definition FROM jsonb_array_elements(item.medical_types) WITH ORDINALITY AS x(t,ord)
   WHERE t->>'id'<>'driver-licence-medical' AND t->>'name' NOT ILIKE '%driver%licen%medical%';
   SELECT jsonb_object_agg(key,value || jsonb_build_object(
     'acceptedMedicalTypeIds',coalesce(value->'acceptedMedicalTypeIds','[]')-'driver-licence-medical',
     'instructorMedicalTypeIds',coalesce(value->'instructorMedicalTypeIds','[]')-'driver-licence-medical'))
   INTO rules FROM jsonb_each(item.licence_medical_requirements);
   UPDATE training_syllabus_settings SET medical_types=definition,licence_medical_requirements=rules,updated_at=now(),updated_by=auth.uid() WHERE id=item.id;
 END LOOP;

 -- Retire the option in database defaults as well, without replacing custom settings.
 SELECT column_default INTO original_default FROM information_schema.columns WHERE table_schema='public' AND table_name='training_syllabus_settings' AND column_name='medical_types';
 EXECUTE 'SELECT '||original_default INTO definition;
 SELECT jsonb_agg(t ORDER BY ord) INTO definition FROM jsonb_array_elements(definition) WITH ORDINALITY AS x(t,ord) WHERE t->>'id'<>'driver-licence-medical';
 EXECUTE format('ALTER TABLE public.training_syllabus_settings ALTER COLUMN medical_types SET DEFAULT %L::jsonb',definition);
 SELECT column_default INTO original_default FROM information_schema.columns WHERE table_schema='public' AND table_name='training_syllabus_settings' AND column_name='licence_medical_requirements';
 EXECUTE 'SELECT '||original_default INTO rules;
 SELECT jsonb_object_agg(key,value || jsonb_build_object(
   'acceptedMedicalTypeIds',coalesce(value->'acceptedMedicalTypeIds','[]')-'driver-licence-medical',
   'instructorMedicalTypeIds',coalesce(value->'instructorMedicalTypeIds','[]')-'driver-licence-medical'))
 INTO rules FROM jsonb_each(rules);
 EXECUTE format('ALTER TABLE public.training_syllabus_settings ALTER COLUMN licence_medical_requirements SET DEFAULT %L::jsonb',rules);
END $migration$;
NOTIFY pgrst,'reload schema';
