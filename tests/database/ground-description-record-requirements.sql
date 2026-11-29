\set ON_ERROR_STOP on
begin;
create schema private;
create function private.assert_function_permission_manifest() returns void language sql as $$select$$;
create function public.current_user_is_admin() returns boolean language sql as $$select true$$;
create table payment_methods(id uuid primary key,name text,description text,active boolean,display_order int,allow_account_topup boolean,is_system boolean,system_key text,updated_at timestamptz);
create table flight_types(id uuid primary key,name text,description text,active boolean,allowed_roles text[],display_order int,forced_payment_method_id uuid,ground_session_enabled boolean,ground_session_hourly_rate numeric,xero_item_code text,xero_account_code text,updated_at timestamptz);
create table ground_session_description_options(id uuid primary key,name text,description text,active boolean,display_order int,pricing_mode text,fixed_rate numeric,flight_type_id uuid,updated_at timestamptz);
create table ground_session_rates(description_option_id uuid,flight_type_id uuid,enabled boolean,hourly_rate numeric,updated_at timestamptz,unique(description_option_id,flight_type_id));
insert into ground_session_description_options(id,name) values ('11111111-1111-4111-8111-111111111111','Exam'),('22222222-2222-4222-8222-222222222222','Weather Briefing'),('33333333-3333-4333-8333-333333333333','Ground Session');
\ir ../../supabase/migrations/20260913120000_ground_description_record_requirements.sql
do $$
declare options jsonb; methods jsonb:='[{"id":"44444444-4444-4444-8444-444444444444","name":"Cash","active":true}]'; types jsonb:='[{"id":"55555555-5555-4555-8555-555555555555","name":"Standard","active":true}]';
begin
 if (select requires_training_record from ground_session_description_options where name='Exam') then raise exception 'Exam must be excluded by default'; end if;
 if exists(select 1 from ground_session_description_options where name<>'Exam' and not requires_training_record) then raise exception 'Teaching sessions must require records'; end if;
 options:='[{"id":"11111111-1111-4111-8111-111111111111","name":"Exam","pricingMode":"fixed","requiresTrainingRecord":true}]';
 perform save_billing_configuration(methods,types,options);
 if not (select requires_training_record from ground_session_description_options where name='Exam') then raise exception 'Enabling record requirement did not persist'; end if;
 options:=jsonb_set(options,'{0,requiresTrainingRecord}','false');
 perform save_billing_configuration(methods,types,options);
 if (select requires_training_record from ground_session_description_options where name='Exam') then raise exception 'Disabling record requirement did not persist'; end if;
 perform save_billing_configuration(methods,types,options #- '{0,requiresTrainingRecord}');
 if (select requires_training_record from ground_session_description_options where name='Exam') then raise exception 'Older clients must preserve explicit settings'; end if;
end$$;
rollback;
