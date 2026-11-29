BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"f0b05234-4be9-4791-86be-25a288fb54c3","role":"authenticated","aal":"aal2"}',true);
INSERT INTO instructor_manual_due_dates(instructor_id,check_type,due_date,notes) VALUES
('e8507a59-1eb3-4e83-bab0-4d3e3a297cda','sp_check','2027-02-01','Rollback test: existing logbook'),
('e8507a59-1eb3-4e83-bab0-4d3e3a297cda','sp_check','2027-02-02','Rollback test: correction');
DO $$ BEGIN
IF (SELECT count(*) FROM instructor_manual_due_dates WHERE notes LIKE 'Rollback test:%' AND recorded_by=auth.uid())<>2 THEN RAISE EXCEPTION 'Audit history missing'; END IF;
BEGIN
 UPDATE instructor_manual_due_dates SET notes='Changed';
 RAISE EXCEPTION 'Audit modification allowed';
EXCEPTION WHEN insufficient_privilege THEN NULL; END;
BEGIN
 INSERT INTO instructor_manual_due_dates(instructor_id,check_type,due_date,notes,recorded_at) VALUES('e8507a59-1eb3-4e83-bab0-4d3e3a297cda','renewal','2027-01-01','Forged timestamp','2020-01-01');
 RAISE EXCEPTION 'Audit timestamp spoof allowed';
EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claims','{"sub":"e8507a59-1eb3-4e83-bab0-4d3e3a297cda","role":"authenticated","aal":"aal2"}',true);
DO $$ BEGIN
IF (SELECT count(*) FROM instructor_manual_due_dates WHERE notes LIKE 'Rollback test:%')<>2 THEN RAISE EXCEPTION 'Own dates unreadable'; END IF;
END $$;
SELECT set_config('request.jwt.claims','{"sub":"0c319c99-bcb8-47ac-8e28-f483d2ed1744","role":"authenticated","aal":"aal2"}',true);
DO $$ BEGIN
IF EXISTS(SELECT 1 FROM instructor_manual_due_dates WHERE notes LIKE 'Rollback test:%') THEN RAISE EXCEPTION 'Other member can read'; END IF;
BEGIN
 INSERT INTO instructor_manual_due_dates(instructor_id,check_type,due_date,notes) VALUES('e8507a59-1eb3-4e83-bab0-4d3e3a297cda','renewal','2027-01-01','Unauthorised write');
 RAISE EXCEPTION 'Member write allowed';
EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT 'PASS: CFI saves, audit retains corrections, actor/time protected, instructor reads own, members cannot read others or write' result;
ROLLBACK;
