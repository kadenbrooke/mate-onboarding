-- 0027-demo-restore.sql: puts the demo session back to a snapshot taken by
-- 0027-demo-snapshot.sql. A WRITE to production: founder-gated like any apply.
--
-- Order: run rollback-0027_demo_dash_refresh.sql FIRST (stop-only: it stops
-- the hourly rebuild), then this file. It refuses while demo-dash-refresh is
-- still scheduled, so the next hourly run cannot overwrite the restore.
--
-- __SNAPSHOT_JSON__ below is replaced by the snapshot file's contents before
-- sending (see 0027_demo_dash_refresh.RUNBOOK.md). Send it through the
-- Management API database/query, not psql-verified: message bodies in the
-- snapshot can contain backslash escapes, which psql-verified's meta-command
-- scan refuses.
--
-- What it restores: every demo-session row 0027 deleted, the session fields
-- 0027 set (agent_enabled, operator_phone, collected), and the old
-- demo-dash-date-roll job (schedule and SQL as captured). What it skips on
-- purpose: ad_metrics, because the old row is a real client's campaign and
-- must not go back on the public page.
--
-- One DO block = one transaction: any failure leaves the data as it was.
do $restore$
declare
  c_demo constant uuid := 'b7573135-d4ec-43bb-bf33-a1d365739784';
  snap   jsonb := $snap$__SNAPSHOT_JSON__$snap$::jsonb;
  t      text;
  cols   text;
  ident  boolean;
  v_bad  bigint;
begin
  if snap ->> 'kind' is distinct from 'mate-demo-snapshot-0027'
     or (snap ->> 'session_id')::uuid is distinct from c_demo then
    raise exception 'restore: not a 0027 demo snapshot for %, refusing', c_demo;
  end if;
  perform 1 from public.onboarding_sessions where id = c_demo and is_demo for update;
  if not found then
    raise exception 'restore: session % is missing or not is_demo, refusing', c_demo;
  end if;
  if exists (select 1 from pg_extension where extname = 'pg_cron')
     and exists (select 1 from cron.job where jobname = 'demo-dash-refresh') then
    raise exception 'restore: demo-dash-refresh is still scheduled; run rollback-0027 first';
  end if;

  -- Clear what 0027 wrote, with 0027's scope: lead children by demo lead AND
  -- demo session (refunds first), then parents, then the session tables.
  delete from public.lead_messages
   where session_id = c_demo and lead_id in (select id from public.client_leads where session_id = c_demo);
  if to_regclass('public.lead_postcall') is not null then
    execute 'delete from public.lead_postcall
              where session_id = $1 and lead_id in (select id from public.client_leads where session_id = $1)'
      using c_demo;
  end if;
  delete from public.client_lead_payments
   where session_id = c_demo and amount_cents < 0
     and lead_id in (select id from public.client_leads where session_id = c_demo);
  delete from public.client_lead_payments
   where session_id = c_demo and lead_id in (select id from public.client_leads where session_id = c_demo);
  foreach t in array array['lead_messages', 'lead_postcall', 'client_lead_payments'] loop
    continue when to_regclass('public.' || t) is null;
    execute format('select count(*) from public.%I c join public.client_leads l on l.id = c.lead_id
                     where l.session_id = $1', t) into v_bad using c_demo;
    if v_bad > 0 then
      raise exception 'restore: % % row(s) of another session reference demo leads, refusing', v_bad, t;
    end if;
  end loop;
  foreach t in array array['client_leads', 'client_events', 'client_appointments', 'client_reactivation',
                           'client_reactivation_wins', 'client_reputation', 'client_reviews',
                           'client_incidents', 'qb_metrics'] loop
    execute format('delete from public.%I where session_id = $1', t) using c_demo;
  end loop;
  -- The Bramblecrest ad rows go too; the old real-client row is not restored.
  delete from public.ad_metrics where session_id = c_demo;

  -- Session fields first, so the operator-phone lead guard sees the old line.
  update public.onboarding_sessions
     set agent_enabled  = (snap -> 'session' ->> 'agent_enabled')::boolean,
         operator_phone = snap -> 'session' ->> 'operator_phone',
         collected      = snap -> 'session' -> 'collected'
   where id = c_demo;

  -- Rows, parents before children. Generated columns (client_leads.is_test)
  -- are left out of the column list; identity columns keep their old values.
  foreach t in array array['client_leads', 'lead_messages', 'lead_postcall', 'client_lead_payments',
                           'client_events', 'client_appointments', 'client_reactivation',
                           'client_reactivation_wins', 'client_reputation', 'client_reviews',
                           'client_incidents', 'qb_metrics'] loop
    continue when to_regclass('public.' || t) is null
               or coalesce(jsonb_array_length(snap -> 'rows' -> t), 0) = 0;
    select string_agg(quote_ident(attname), ', ' order by attnum), bool_or(attidentity = 'a')
      into cols, ident
      from pg_attribute
     where attrelid = ('public.' || t)::regclass and attnum > 0 and not attisdropped and attgenerated = '';
    execute format('insert into public.%I (%s) %s select %s from jsonb_populate_recordset(null::public.%I, $1) %s',
                   t, cols, case when ident then 'overriding system value' else '' end, cols, t,
                   -- payments before refunds: the insert guard keeps each lead's total >= 0
                   case when t = 'client_lead_payments' then 'order by amount_cents desc' else '' end)
      using snap -> 'rows' -> t;
  end loop;

  -- The old daily job, exactly as captured.
  if jsonb_typeof(snap -> 'cron') = 'object' then
    perform cron.schedule(snap -> 'cron' ->> 'jobname', snap -> 'cron' ->> 'schedule', snap -> 'cron' ->> 'command');
  end if;
end
$restore$;
