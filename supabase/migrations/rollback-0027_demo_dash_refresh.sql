-- rollback-0027_demo_dash_refresh.sql
--
-- Undoes 0027: stops the hourly demo rebuild and drops its two functions.
--
-- What it cannot undo: 0027 replaced the demo session's rows (b7573135 only)
-- with the Bramblecrest dataset. Those rows stay until something rewrites
-- them; the old July seed is not restored (it was the broken data, with the
-- future-dated jobs and a real client's ad campaign).
--
-- The old daily job, demo-dash-date-roll, is NOT re-created here because its
-- SQL was never committed. To be able to restore it, capture it read-only
-- BEFORE applying 0027:
--   select jobname, schedule, command from cron.job where jobname = 'demo-dash-date-roll';
-- and re-schedule it from that output if ever needed.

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
