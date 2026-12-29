-- rollback-0028_demo_counter_bump_grants.sql
--
-- Puts back the open access 0028 removed. This REOPENS the hole: anyone holding the
-- publishable key can use up the demo's daily limits again. Only for the case where
-- a legitimate caller turns out not to use service_role; prefer granting that one
-- role instead.
--
-- It restores the grants 0003 left on a stock Supabase project. Take a snapshot of
-- the live ones before applying 0028 and compare:
--   select proacl from pg_proc where oid = 'public.demo_counter_bump(text,text,integer)'::regprocedure;

grant execute on function public.demo_counter_bump(text, text, integer) to public, anon, authenticated;
