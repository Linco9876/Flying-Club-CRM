begin;
select set_config('request.jwt.claims','{"sub":"f0b05234-4be9-4791-86be-25a288fb54c3","role":"authenticated","aal":"aal2"}',true);
do $$
declare a uuid; m uuid; invoice text; total numeric; jobs_before integer; p public.membership_financial_periods%rowtype;
begin
 select b.application_id,b.invoice_id,b.amount into a,invoice,total
 from membership_application_billing b join membership_applications app on app.id=b.application_id
 where app.status='pending' and b.invoice_status='PAID' and b.amount_outstanding=0
 order by b.created_at desc limit 1;
 if a is null then raise exception 'No paid pending application available for rollback check'; end if;
 select count(*) into jobs_before from membership_application_billing;
 m:=public.decide_membership_application(a,'approve','Rolled-back approval/invoice regression test');
 select fp.* into p from membership_financial_periods fp join membership_application_billing b on b.financial_year_start=fp.financial_year_start where fp.membership_id=m and b.application_id=a;
 if p.xero_invoice_id is distinct from invoice or p.fee_disposition<>'paid' or p.xero_amount_due<>0 or p.xero_invoice_status<>'PAID' or p.amount_due<>total or p.financially_cleared_at is null then
  raise exception 'Approval did not retain the existing paid invoice: %',row_to_json(p);
 end if;
 if (select count(*) from membership_application_billing)<>jobs_before then raise exception 'Approval created a new application invoice request'; end if;
 if (select count(*) from membership_financial_periods where membership_id=m and xero_invoice_id=invoice)<>1 then raise exception 'Invoice attached more than once'; end if;
end $$;
select 'PASS: approval links the same invoice, retains original amount, shows paid and zero outstanding, and creates no extra invoice request. Approval rolled back.' result;
rollback;
