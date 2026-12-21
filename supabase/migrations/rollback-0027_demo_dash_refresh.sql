-- rollback-0027_demo_dash_refresh.sql
--
-- STOP-ONLY ROLLBACK. It stops the hourly demo rebuild (unschedules
-- demo-dash-refresh) and drops its two functions. That is all it does:
--   * it restores NO rows: the demo session's (b7573135) data stays as the
--     last refresh left it;
--   * it does NOT re-create the old daily job, demo-dash-date-roll, whose SQL
--     was never committed anywhere.
-- A full restore is MANUAL, by hand, from the read-only snapshot taken
-- BEFORE 0027 is applied (demo-session rows + the old cron job's SQL), after
-- this file has run. There is no restore script in the repo on purpose; see
-- 0027_demo_dash_refresh.RUNBOOK.md.

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'demo-dash-refresh') then
      perform cron.unschedule('demo-dash-refresh');
    end if;
  end if;
end
$$;

drop function if exists public.refresh_demo_dash(timestamptz);
drop function if exists public.demo_dash_rand(text);
