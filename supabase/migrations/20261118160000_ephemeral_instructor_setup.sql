-- Instructor setup is now an ephemeral role-assignment prompt.
-- Preserve old checklist/audit rows and all Area mappings for historical audit.
DROP TRIGGER IF EXISTS new_instructor_setup ON public.user_roles;
