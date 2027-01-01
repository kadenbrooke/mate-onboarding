-- 0028: only the server may call demo_counter_bump().
--
-- 0003 created it SECURITY DEFINER and granted execute to service_role, but never
-- took back the execute that Postgres gives PUBLIC on every new function (and that
-- Supabase's default privileges give anon and authenticated). So anyone holding the
-- publishable key could call it over /rest/v1/rpc and use up the demo's daily
-- limits: texts, builds, reads, and the one-text-per-call claim.
--
-- Every caller in this repo (the Next server routes and the demo edge functions)
-- uses the service_role key, so nothing legitimate changes.
--
-- NOT APPLIED. Founder-gated like every migration here.
-- rollback-0028_demo_counter_bump_grants.sql keeps the server's access and reopens nothing.

revoke execute on function public.demo_counter_bump(text, text, integer) from public, anon, authenticated;
grant execute on function public.demo_counter_bump(text, text, integer) to service_role;

-- Check after applying (expect false, false, true):
--   select has_function_privilege('anon', 'public.demo_counter_bump(text,text,integer)', 'execute'),
--          has_function_privilege('authenticated', 'public.demo_counter_bump(text,text,integer)', 'execute'),
--          has_function_privilege('service_role', 'public.demo_counter_bump(text,text,integer)', 'execute');
