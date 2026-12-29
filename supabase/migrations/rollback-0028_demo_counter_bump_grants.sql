-- rollback-0028_demo_counter_bump_grants.sql
--
-- 0028 only took execute away from PUBLIC, anon and authenticated, which nothing in
-- this repo uses. So there is nothing to give back: doing so could open the function
-- to roles the live database already denied before 0028. This only makes sure the
-- one role that needs it has it.
--
-- If some other caller turns out to need it, grant that one role by name in a new
-- migration.

grant execute on function public.demo_counter_bump(text, text, integer) to service_role;
