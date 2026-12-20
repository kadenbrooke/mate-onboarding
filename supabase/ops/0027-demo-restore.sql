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
-- Before any write it validates the whole snapshot: allowed top-level,
-- session and cron keys only; only the 13 snapshot tables; every row key a
-- live column; every row's session_id the demo session; every lead child
-- pointing at a lead in the snapshot's own client_leads. Any mismatch RAISEs.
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
  v_keys text;
  v_lead_ids uuid[];
  c_tables constant text[] := array['client_leads', 'lead_messages', 'lead_postcall', 'client_lead_payments',
    'client_events', 'client_appointments', 'client_reactivation', 'client_reactivation_wins',
    'client_reputation', 'client_reviews', 'client_incidents', 'ad_metrics', 'qb_metrics'];
  c_children constant text[] := array['lead_messages', 'lead_postcall', 'client_lead_payments'];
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

  -- -------------------------------------------------------------------------
  -- Validate the WHOLE snapshot before any write. jsonb_populate_recordset
  -- would insert whatever the JSON holds, so nothing is trusted: every key,
  -- every table, every row's session, every child's lead. Any mismatch
  -- RAISEs, and since nothing has been written yet, nothing is.
  -- -------------------------------------------------------------------------
  -- Top level: exactly the keys 0027-demo-snapshot.sql writes.
  select string_agg(k, ', ') into v_keys from jsonb_object_keys(snap) k
   where k not in ('kind', 'taken_at', 'session_id', 'session', 'cron', 'rows');
  if v_keys is not null then
    raise exception 'restore: unexpected top-level key(s): %', v_keys;
  end if;
  if jsonb_typeof(snap -> 'session') is distinct from 'object'
     or jsonb_typeof(snap -> 'rows') is distinct from 'object' then
    raise exception 'restore: snapshot needs a session object and a rows object';
  end if;

  -- Session: only the four fields the snapshot takes, and it was a demo.
  select string_agg(k, ', ') into v_keys from jsonb_object_keys(snap -> 'session') k
   where k not in ('agent_enabled', 'operator_phone', 'collected', 'is_demo');
  if v_keys is not null then
    raise exception 'restore: unexpected session key(s): %', v_keys;
  end if;
  if (snap -> 'session' ->> 'is_demo') is distinct from 'true' then
    raise exception 'restore: snapshot session is not marked is_demo';
  end if;
  if coalesce(jsonb_typeof(snap -> 'session' -> 'collected'), 'missing') not in ('object', 'null') then
    raise exception 'restore: session.collected must be an object';
  end if;

  -- Cron: absent/null, or the one old job by name, nothing else. Its command
  -- runs as postgres once scheduled: the runbook has the founder read it
  -- before this file is sent.
  if jsonb_typeof(snap -> 'cron') = 'object' then
    select string_agg(k, ', ') into v_keys from jsonb_object_keys(snap -> 'cron') k
     where k not in ('jobname', 'schedule', 'command', 'active');
    if v_keys is not null then
      raise exception 'restore: unexpected cron key(s): %', v_keys;
    end if;
    if snap -> 'cron' ->> 'jobname' is distinct from 'demo-dash-date-roll'
       or snap -> 'cron' ->> 'schedule' is null or snap -> 'cron' ->> 'command' is null then
      raise exception 'restore: cron must be demo-dash-date-roll with a schedule and a command';
    end if;
  elsif snap ? 'cron' and jsonb_typeof(snap -> 'cron') <> 'null' then
    raise exception 'restore: cron must be an object or null';
  end if;

  -- Tables: only the 13 the snapshot query reads.
  select string_agg(k, ', ') into v_keys from jsonb_object_keys(snap -> 'rows') k
   where k <> all (c_tables);
  if v_keys is not null then
    raise exception 'restore: unexpected table(s) in rows: %', v_keys;
  end if;

  foreach t in array c_tables loop
    continue when not (snap -> 'rows' ? t);
    if jsonb_typeof(snap -> 'rows' -> t) is distinct from 'array' then
      raise exception 'restore: rows.% must be an array', t;
    end if;
    continue when jsonb_array_length(snap -> 'rows' -> t) = 0;
    if to_regclass('public.' || t) is null then
      raise exception 'restore: snapshot has % rows but the table does not exist', t;
    end if;
    -- Each row an object whose keys are all live columns of the table.
    if exists (select 1 from jsonb_array_elements(snap -> 'rows' -> t) e where jsonb_typeof(e) <> 'object') then
      raise exception 'restore: rows.% holds a non-object', t;
    end if;
    select string_agg(distinct k, ', ') into v_keys
      from jsonb_array_elements(snap -> 'rows' -> t) e, jsonb_object_keys(e) k
     where k not in (select attname from pg_attribute
                      where attrelid = ('public.' || t)::regclass and attnum > 0 and not attisdropped);
    if v_keys is not null then
      raise exception 'restore: rows.% has key(s) that are not columns: %', t, v_keys;
    end if;
    -- Every row belongs to the demo session (a missing session_id fails too).
    select count(*) into v_bad from jsonb_array_elements(snap -> 'rows' -> t) e
     where (e ->> 'session_id') is distinct from c_demo::text;
    if v_bad > 0 then
      raise exception 'restore: % row(s) in rows.% are not session %', v_bad, t, c_demo;
    end if;
  end loop;

  -- Leads: every id present and unique; these are the only leads children
  -- may reference.
  v_lead_ids := array(select (e ->> 'id')::uuid
                        from jsonb_array_elements(coalesce(snap -> 'rows' -> 'client_leads', '[]'::jsonb)) e);
  if array_position(v_lead_ids, null) is not null
     or cardinality(v_lead_ids) <> (select count(distinct x) from unnest(v_lead_ids) x) then
    raise exception 'restore: client_leads rows need unique, non-null ids';
  end if;
  foreach t in array c_children loop
    continue when not (snap -> 'rows' ? t);
    select count(*) into v_bad from jsonb_array_elements(snap -> 'rows' -> t) e
     where (e ->> 'lead_id') is null or (e ->> 'lead_id')::uuid <> all (v_lead_ids);
    if v_bad > 0 then
      raise exception 'restore: % row(s) in rows.% do not reference a lead in this snapshot', v_bad, t;
    end if;
  end loop;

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
  foreach t in array c_children loop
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
