-- 0027_demo_dash_refresh.sql
--
-- The public sample dashboard (/dash/demo, session b7573135, is_demo) gets ONE
-- source for its fake data: public.refresh_demo_dash(p_now). It wipes every
-- demo-session row the dashboard reads and rebuilds four months of a healthy
-- pest-control business with all five agents working, every timestamp placed
-- relative to p_now. pg_cron runs it hourly, so the demo always reads as "this
-- week" and never freezes on the day it was seeded.
--
-- Why it replaces the old setup:
--   * The data came from scripts/seed-demo-leads.mjs (run once in July) plus a
--     live-only pg_cron job, demo-dash-date-roll (5 8 * * *), whose SQL was never
--     committed. That job pushes timestamps forward a day at a time. By
--     2026-12-20 every serviced lead's status_updated_at sat in the FUTURE
--     (2027-01-04), so the dashboard counted 0 jobs this month and drew a flat
--     Recovered line, while new leads were stamped later today.
--   * Its summary rows (reputation, reactivation) were typed-in constants that
--     no other table agreed with, and the ad zone still held a real client's
--     campaign, written to the demo session before the 2026-07-31 fix.
--   Here every summary number is COUNTED from the rows inserted in the same run
--   (one count, one place): reviews, review asks, referrals, reactivation
--   outreach and wins, ad leads, QuickBooks receivables and collections.
--
-- The demo business: Bramblecrest Pest Control, a made-up Utah County
-- pest-control company (collected.company.name; mate_name and brand are left
-- alone, so the Auto Mate chrome and the generic demo PWA manifest are
-- unchanged). Services: General pest, Rodent, Termite, and Mosquito in season
-- (April to September; Spider the rest of the year).
--
-- Fake data only: invented first names with a last initial, 555-01xx numbers
-- (801 and 385, the fictional range), no street addresses, campaign ids
-- prefixed "demo-".
--
-- Fixed story values, shared with the Auto Mate 5 story page:
--   Jordan Ellis, +18015550142, General pest (ants), Lehi, $349, source "call",
--   id = md5('mate-demo-lead:jordan-ellis')::uuid (same on every run).
--   T = the most recent Thursday before today (America/Denver):
--     T-8 16:47 missed call, texted back in 47s
--     T-6, T-4, T-2 Cultivator follow-ups (days 2, 4, 6)
--     T-1 Jordan replies (day 7), booked for Thursday 9:00 AM, tech Sam
--     T   job done and paid, review ask, 5-star Google review that evening
--   Reactivator: 240 past customers texted, 31 replied, 9 rebooked, $3,141
--   booked (9 jobs; with Jordan's $349 that is the story's 10 jobs, $3,490).
--   Dana W. is one of the 9: spiders, booked for next Tuesday 10:00 AM.
--
-- Safety:
--   * Refuses to run unless b7573135 exists AND is_demo = true, so a wrong id
--     can never wipe a real client.
--   * Touches only rows whose session_id is the demo session. Before any
--     write it refuses (RAISE, nothing written) if a foreign key it does not
--     know points into a table it clears, or if any lead child row
--     (lead_messages, lead_postcall, client_lead_payments) crosses the demo
--     session boundary in either direction. Lead children are then deleted
--     explicitly, scoped by demo lead AND demo session, before their parents,
--     so no ON DELETE CASCADE fires. No other tenant, no CRM table (contacts / client_capabilities live in our CRM; the demo's
--     5/5 crew is supplied by the app, see src/lib/portal/demo.ts).
--   * Not SECURITY DEFINER. Execute is revoked from public, anon,
--     authenticated and service_role: only the owner (postgres, which pg_cron
--     runs as) can call it, so no API key can wipe the demo.
--   * One transaction per run: a failure leaves the previous data in place.
--   * Month boundaries are UTC, matching the Node server (TZ unset, UTC) that
--     computes the Month Overview.
--
-- Rollback: rollback-0027_demo_dash_refresh.sql is STOP-ONLY: it unschedules
-- the hourly job and drops both functions. It restores no rows and does not
-- re-create demo-dash-date-roll. Restoring needs the read-only snapshot taken
-- before apply (demo-session rows + the old cron job's SQL); see
-- supabase/migrations/0027_demo_dash_refresh.RUNBOOK.md.

-- ---------------------------------------------------------------------------
-- 1. Deterministic pseudo-random in [0, 1) from a text seed
-- ---------------------------------------------------------------------------
-- Same seed, same number, every run: the dataset keeps its shape hour to hour
-- and only slides along the clock.
create or replace function public.demo_dash_rand(p_seed text)
returns double precision
language sql
immutable
parallel safe
set search_path = pg_catalog, pg_temp
as $$
  select (('x' || substr(md5(p_seed), 1, 8))::bit(32)::bigint)::double precision / 4294967296.0
$$;

-- ---------------------------------------------------------------------------
-- 2. The rebuild
-- ---------------------------------------------------------------------------
create or replace function public.refresh_demo_dash(p_now timestamptz default now())
returns jsonb
language plpgsql
set search_path = public, pg_catalog, pg_temp
as $$
declare
  c_demo   constant uuid := 'b7573135-d4ec-43bb-bf33-a1d365739784';
  c_jordan constant uuid := md5('mate-demo-lead:jordan-ellis')::uuid;
  c_tz     constant text := 'America/Denver';
  v_today  date := (p_now at time zone c_tz)::date;
  -- Story Thursday: the most recent Thursday strictly before today.
  v_thu    date;
  -- Dana's visit: the first Tuesday strictly after today.
  v_tue    date;
  v_month_start timestamptz := date_trunc('month', p_now, 'UTC');
  v_since_month interval;
  v_qb_start timestamptz;
  v_qb_end   timestamptz;
  v_other_cents bigint;
  v_summary jsonb;
  v_child text;
  v_bad bigint;
  v_fk text;
  -- Lead phones: the fictional 555-01xx range in 801 and 385. 0100 is the
  -- demo operator line, 0142 is Jordan's, 385-555-0190..0199 are left for the
  -- missed calls that never became leads. One list, used by the pre-write
  -- is_test check AND by the phone assignment below.
  v_pool text[] := array(
    select p from (
      select 1 as grp, x, '+1801555' || lpad(x::text, 4, '0') as p from generate_series(101, 199) x where x <> 142
      union all
      select 2, x, '+1385555' || lpad(x::text, 4, '0') from generate_series(101, 189) x
    ) z order by grp, x);
  c_jordan_phone constant text := '+18015550142';
  v_attgen "char";
  v_expr text;
begin
  -- Never wipe anything that is not the public demo.
  perform 1 from public.onboarding_sessions where id = c_demo and is_demo for update;
  if not found then
    raise exception 'refresh_demo_dash: session % is missing or not is_demo, refusing', c_demo;
  end if;

  v_thu := v_today - (case when extract(isodow from v_today)::int = 4 then 7
                           else (extract(isodow from v_today)::int - 4 + 7) % 7 end);
  v_tue := v_today + (case when extract(isodow from v_today)::int = 2 then 7
                           else (2 - extract(isodow from v_today)::int + 7) % 7 end);
  v_since_month := p_now - v_month_start;

  -- -------------------------------------------------------------------------
  -- Blast-radius guard. Runs before ANY write; a RAISE here rolls back the
  -- whole call, so nothing is written or deleted.
  -- -------------------------------------------------------------------------
  -- (a) The only foreign keys into the tables this function deletes from must
  --     be the three known lead children. Any other FK (a table added later,
  --     in any schema) could be cascaded into or block the delete, so refuse
  --     until this function is taught about it.
  select string_agg(format('%s -> %s (%s)', c.conrelid::regclass, c.confrelid::regclass, c.conname), ', ')
    into v_fk
    from pg_constraint c
   where c.contype = 'f'
     and c.confrelid in (
       select r from unnest(array[
         to_regclass('public.client_leads'), to_regclass('public.lead_messages'),
         to_regclass('public.lead_postcall'), to_regclass('public.client_lead_payments'),
         to_regclass('public.client_events'), to_regclass('public.client_appointments'),
         to_regclass('public.client_reactivation'), to_regclass('public.client_reactivation_wins'),
         to_regclass('public.client_reputation'), to_regclass('public.client_reviews'),
         to_regclass('public.client_incidents'), to_regclass('public.ad_metrics'),
         to_regclass('public.qb_metrics')]) r
       where r is not null)
     and not (c.confrelid = to_regclass('public.client_leads')
              and c.conrelid in (to_regclass('public.lead_messages'),
                                 to_regclass('public.lead_postcall'),
                                 to_regclass('public.client_lead_payments')));
  if v_fk is not null then
    raise exception 'refresh_demo_dash: unexpected foreign key(s) into the tables it clears: %, refusing', v_fk;
  end if;

  -- (b) Each lead child carries its own session_id, and nothing in the schema
  --     ties it to the lead's (client_lead_payments has no session FK at
  --     all). Refuse if a child of a demo lead belongs to another session (a
  --     cascade would delete another tenant's row), or a demo-session child
  --     hangs off another tenant's lead (the data is crossed; a human looks).
  foreach v_child in array array['lead_messages', 'lead_postcall', 'client_lead_payments'] loop
    continue when to_regclass('public.' || v_child) is null;
    execute format(
      'select count(*) from public.%I c join public.client_leads l on l.id = c.lead_id
        where (l.session_id = $1 and c.session_id is distinct from $1)
           or (c.session_id = $1 and l.session_id is distinct from $1)', v_child)
      into v_bad using c_demo;
    if v_bad > 0 then
      raise exception 'refresh_demo_dash: % % row(s) cross the demo session boundary, refusing', v_bad, v_child;
    end if;
  end loop;

  -- (c) Every demo lead must reach the dashboard, which reads client_leads
  --     with is_test = false. On the live project is_test is GENERATED from
  --     the phone (amos migration 032, the founder and reseller tester
  --     phones). Evaluate the column's own expression (or its default, on a
  --     database where it is a plain column) against every phone this
  --     function can give a lead, before writing anything. NULL counts as
  --     hidden. An expression that reads any column but phone fails here too,
  --     which is also a refusal.
  select a.attgenerated, pg_get_expr(d.adbin, d.adrelid)
    into v_attgen, v_expr
    from pg_attribute a
    left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
   where a.attrelid = 'public.client_leads'::regclass and a.attname = 'is_test' and not a.attisdropped;
  if not found then
    raise exception 'refresh_demo_dash: client_leads.is_test is missing (the dashboard filters on it), refusing';
  end if;
  if v_expr is null then
    raise exception 'refresh_demo_dash: client_leads.is_test has no default or generation expression (would be NULL, hidden), refusing';
  end if;
  execute format('select count(*) from unnest($1::text[]) as u(phone) where (%s) is distinct from false', v_expr)
    into v_bad using v_pool || c_jordan_phone;
  if v_bad > 0 then
    raise exception 'refresh_demo_dash: % demo phone(s) evaluate is_test <> false under %, refusing', v_bad, v_expr;
  end if;

  -- Gate signals for the zones (a business that has connected everything) and
  -- the business name. mate_name and brand are left alone.
  update public.onboarding_sessions
     set agent_enabled  = true,
         operator_phone = '+18015550100',
         collected      = coalesce(collected, '{}'::jsonb)
                          || jsonb_build_object(
                               'google_connected', true,
                               'company', coalesce(collected -> 'company', '{}'::jsonb)
                                          || '{"name": "Bramblecrest Pest Control"}'::jsonb)
   where id = c_demo;

  -- Clear. Lead children first, each scoped by BOTH the demo lead and the
  -- demo session, so the parent delete below has nothing left to cascade.
  delete from public.lead_messages
   where session_id = c_demo
     and lead_id in (select id from public.client_leads where session_id = c_demo);
  if to_regclass('public.lead_postcall') is not null then
    execute 'delete from public.lead_postcall
              where session_id = $1
                and lead_id in (select id from public.client_leads where session_id = $1)'
      using c_demo;
  end if;
  -- Refunds before payments: the payment delete guard (0021) refuses a delete
  -- that would leave a lead's collected total below zero.
  delete from public.client_lead_payments
   where session_id = c_demo and amount_cents < 0
     and lead_id in (select id from public.client_leads where session_id = c_demo);
  delete from public.client_lead_payments
   where session_id = c_demo
     and lead_id in (select id from public.client_leads where session_id = c_demo);

  -- Belt and braces: if any child row still points at a demo lead, the
  -- parent delete would cascade into it. Refuse (rolls back everything).
  foreach v_child in array array['lead_messages', 'lead_postcall', 'client_lead_payments'] loop
    continue when to_regclass('public.' || v_child) is null;
    execute format(
      'select count(*) from public.%I c join public.client_leads l on l.id = c.lead_id
        where l.session_id = $1', v_child)
      into v_bad using c_demo;
    if v_bad > 0 then
      raise exception 'refresh_demo_dash: % % row(s) still reference demo leads, refusing', v_bad, v_child;
    end if;
  end loop;

  delete from public.client_leads             where session_id = c_demo;
  -- No foreign key points at these (checked in (a)), so each delete removes
  -- the demo session's rows and nothing else.
  delete from public.client_events            where session_id = c_demo;
  delete from public.client_appointments      where session_id = c_demo;
  delete from public.client_reactivation      where session_id = c_demo;
  delete from public.client_reactivation_wins where session_id = c_demo;
  delete from public.client_reputation        where session_id = c_demo;
  delete from public.client_reviews           where session_id = c_demo;
  delete from public.client_incidents         where session_id = c_demo;
  delete from public.ad_metrics               where session_id = c_demo;
  delete from public.qb_metrics               where session_id = c_demo;

  -- -------------------------------------------------------------------------
  -- New leads: 120 days, about 1.0/day rising to 1.6/day (a business that grew
  -- once the agents went live). Day 0 always has two.
  -- -------------------------------------------------------------------------
  create temp table demo_lead on commit drop as
  with days as (
    select d, 1.6 - 0.6 * (d / 119.0) as rate
    from generate_series(0, 119) d
  ),
  slots as (
    select d, k
    from days, generate_series(1, 3) k
    where (d = 0 and k <= 2)
       or (d > 0 and k <= floor(rate) + case when public.demo_dash_rand('n:' || d) < rate - floor(rate) then 1 else 0 end)
  ),
  base as (
    select d, k, d || ':' || k as seed,
      public.demo_dash_rand('svc:' || d || ':' || k) as r_svc,
      public.demo_dash_rand('src:' || d || ':' || k) as r_src,
      public.demo_dash_rand('st:'  || d || ':' || k) as r_st,
      public.demo_dash_rand('q:'   || d || ':' || k) as r_q,
      public.demo_dash_rand('h:'   || d || ':' || k) as r_h,
      public.demo_dash_rand('t:'   || d || ':' || k) as r_t
    from slots
  ),
  shaped as (
    select b.*,
      case when r_svc < 0.45 then 'General pest'
           when r_svc < 0.65 then 'Rodent'
           when r_svc < 0.80 then 'Termite'
           when extract(month from v_today - b.d) between 4 and 9 then 'Mosquito'
           else 'Spider' end as service,
      case when r_src < 0.32 then 'call' when r_src < 0.54 then 'text' when r_src < 0.72 then 'meta'
           when r_src < 0.82 then 'referral' else 'google' end as source,
      case
        when d = 0 then case when k = 1 then 'open' else 'booked' end
        when d <= 3 then case when r_st < 0.45 then 'open' when r_st < 0.85 then 'booked' else 'serviced' end
        when d <= 10 then case when r_st < 0.12 then 'open' when r_st < 0.35 then 'booked'
                               when r_st < 0.55 then 'quoted' else 'serviced' end
        when d <= 30 then case when r_st < 0.08 then 'open' when r_st < 0.12 then 'booked'
                               when r_st < 0.40 then 'quoted' else 'serviced' end
        else case when r_st < 0.05 then 'open' when r_st < 0.40 then 'quoted' else 'serviced' end
      end as status,
      -- Local hour of arrival, weighted to the working day, a few evenings.
      (7 + floor(power(r_h, 0.9) * 14))::int as local_hour,
      (floor(r_t * 60))::int as local_min
    from base b
  )
  select
    s.d, s.k, s.seed, s.service, s.source, s.status,
    md5('mate-demo-lead:' || s.seed)::uuid as id,
    (array['Mike R.','Dana W.','Carl B.','Joe M.','Karen B.','Todd R.','Amy S.','Luis G.','Pat H.','Sam T.',
           'Rachel K.','Paige A.','Tanya L.','Greg P.','Maria V.','Derek F.','Holly N.','Chris D.','Angela M.','Kevin S.',
           'Omar F.','Nate C.','Lisa P.','Ryan H.','Megan T.','Scott W.','Jenny F.','Tyler B.','Heather G.','Adam L.',
           'Brian K.','Sofia R.','Wes T.','Carmen D.','Eli J.','Natalie P.','Grant M.','Hannah S.','Marcus L.','Tara B.',
           'Dylan W.','Kelsey N.','Victor A.','Erin C.','Spencer H.','Alicia G.','Trent O.','Monica F.','Caleb V.','Whitney E.',
           'Rosa M.','Garrett P.','Leah K.','Andre T.','Bethany L.','Colton R.','Vanessa J.','Isaac D.','Kristen W.','Logan F.'])
      [1 + ((s.d * 7 + s.k * 31) % 60)] as name,
    (array['Orem','Orem','Provo','Provo','Lehi','Springville','American Fork','Pleasant Grove','Spanish Fork','Saratoga Springs'])
      [1 + (abs(hashtext('city:' || s.seed)) % 10)] as city,
    case s.service
      when 'General pest' then (149 + floor(s.r_q * 25) * 10)::bigint * 100
      when 'Rodent'       then (295 + floor(s.r_q * 91) * 5)::bigint * 100
      when 'Termite'      then (850 + floor(s.r_q * 62) * 25)::bigint * 100
      when 'Mosquito'     then (189 + floor(s.r_q * 26) * 10)::bigint * 100
      else                     (179 + floor(s.r_q * 17) * 10)::bigint * 100
    end as quote_cents,
    (6 + floor(public.demo_dash_rand('frs:' || s.seed) * 34))::int as frs,
    case
      when s.d = 0 then p_now - least(
        case s.k when 1 then interval '38 minutes' else interval '3 hours 10 minutes' end,
        v_since_month * (0.3 * s.k))
      else ((v_today - s.d) + make_interval(hours => s.local_hour, mins => s.local_min)) at time zone c_tz
    end as created_at,
    null::text as phone,
    null::int as dormant_months,
    null::timestamptz as booked_at,
    null::timestamptz as status_at,
    null::text as job_outcome,
    null::timestamptz as outcome_at,
    null::text as lost_reason,
    'agent'::text as handler,
    false as paid
  from shaped s;

  -- Pipeline timing (pest work moves fast: booked within the day, done within
  -- a week). Every stage after creation, never in the future.
  update demo_lead set
    booked_at = case when status = 'open' then null
                     else greatest(created_at + interval '1 minute', least(
                       created_at + make_interval(hours => (1 + floor(demo_dash_rand('b:' || seed) * 20))::int),
                       p_now - make_interval(mins => (20 + floor(demo_dash_rand('bj:' || seed) * 240))::int))) end,
    status_at = case status
      when 'open'     then null
      when 'booked'   then greatest(created_at + interval '1 minute', least(
                             created_at + make_interval(hours => (1 + floor(demo_dash_rand('b:' || seed) * 20))::int),
                             p_now - make_interval(mins => (20 + floor(demo_dash_rand('bj:' || seed) * 240))::int)))
      when 'quoted'   then greatest(created_at + interval '2 minutes', least(
                             created_at + make_interval(hours => (24 + floor(demo_dash_rand('qa:' || seed) * 48))::int),
                             p_now - make_interval(mins => (120 + floor(demo_dash_rand('qj:' || seed) * 1200))::int)))
      else                 greatest(created_at + interval '3 minutes', least(
                             created_at + make_interval(hours => (30 + floor(demo_dash_rand('sa:' || seed) * 120))::int),
                             p_now - make_interval(mins => (120 + floor(demo_dash_rand('sj:' || seed) * 1800))::int)))
    end,
    handler = case when demo_dash_rand('hd:' || seed) < 0.06 then 'human' else 'agent' end;

  -- Reactivator wins: nine past customers (over a year quiet) who rebooked.
  -- Prices sum to $3,141.
  insert into demo_lead (d, k, seed, service, source, status, id, name, city, quote_cents, frs, created_at,
                         dormant_months, booked_at, status_at, handler, paid)
  select r.d, 0, 'revived:' || r.i, r.service, 'revived', r.status,
         md5('mate-demo-lead:revived:' || r.i)::uuid, r.name,
         (array['Orem','Provo','Lehi','American Fork','Springville'])[1 + r.i % 5],
         r.dollars * 100, 9 + r.i * 2,
         ((v_today - r.d) + r.at) at time zone c_tz,
         r.months,
         ((v_today - r.d) + r.at + interval '6 minutes') at time zone c_tz,
         case when r.status = 'serviced'
              then ((v_today - r.d + r.days_to_job) + time '11:30') at time zone c_tz
              else ((v_today - r.d) + r.at + interval '6 minutes') at time zone c_tz end,
         'agent', r.status = 'serviced'
  from (values
    (1, 'Dana W.',    'Spider',       289,  3, time '12:10', 14, 'booked',   0),
    (2, 'Greg P.',    'General pest', 349, 27, time '10:40', 16, 'serviced', 4),
    (3, 'Holly N.',   'General pest', 349, 25, time '11:15', 13, 'serviced', 3),
    (4, 'Marcus L.',  'Rodent',       399, 22, time '10:25', 22, 'serviced', 5),
    (5, 'Rosa M.',    'General pest', 349, 19, time '12:50', 18, 'serviced', 2),
    (6, 'Caleb V.',   'Rodent',       429, 16, time '10:05', 27, 'serviced', 4),
    (7, 'Leah K.',    'General pest', 349, 12, time '11:35', 15, 'serviced', 3),
    (8, 'Trent O.',   'Spider',       279,  8, time '10:55', 20, 'booked',   0),
    (9, 'Bethany L.', 'General pest', 349,  5, time '12:30', 13, 'booked',   0)
  ) as r(i, name, service, dollars, d, at, months, status, days_to_job);

  -- Jordan Ellis, the story lead.
  insert into demo_lead (d, k, seed, service, source, status, id, name, city, quote_cents, frs, created_at,
                         phone, booked_at, status_at, handler, paid)
  values (v_today - v_thu + 8, 0, 'jordan-ellis', 'General pest', 'call', 'serviced', c_jordan,
          'Jordan Ellis', 'Lehi', 34900, 47,
          ((v_thu - 8) + time '16:47') at time zone c_tz,
          c_jordan_phone,
          ((v_thu - 1) + time '18:32:30') at time zone c_tz,
          (v_thu + time '10:30') at time zone c_tz,
          'agent', true);

  -- Phones from v_pool (declared above, checked against is_test in (c)).
  with numbered as (
    select id, row_number() over (order by d, k, seed) as i from demo_lead where phone is null
  ),
  pool as (
    select u.p, u.i from unnest(v_pool) with ordinality as u(p, i)
  )
  update demo_lead l set phone = pool.p from numbered, pool
   where numbered.id = l.id and pool.i = numbered.i;
  -- Every lead got a pool phone (the pool is larger than the lead count).
  if exists (select 1 from demo_lead where phone is null) then
    raise exception 'refresh_demo_dash: phone pool too small for the demo leads, refusing';
  end if;

  -- Jobs completed this month never reads 0, even on the 1st: if fewer than
  -- two serviced jobs landed in the current UTC month, pull the two latest
  -- generated ones into it (still after their creation).
  with recent as (
    select id, row_number() over (order by status_at desc) as rk
    from demo_lead where status = 'serviced' and source <> 'revived' and id <> c_jordan
  )
  update demo_lead l
     set status_at = v_month_start + v_since_month * (case r.rk when 1 then 0.7 else 0.35 end)
    from recent r
   where r.id = l.id and r.rk <= 2
     and (select count(*) from demo_lead where status = 'serviced' and status_at >= v_month_start) < 2
     and v_month_start + v_since_month * 0.35 > l.created_at;

  -- Won = serviced. Some young quotes (termite, rodent work) are accepted and
  -- scheduled: won, deposit taken, visit on the calendar. Old quotes split
  -- into lost and still-thinking.
  update demo_lead set job_outcome = 'won', outcome_at = status_at where status = 'serviced';
  update demo_lead set job_outcome = 'won', outcome_at = least(status_at + interval '20 hours', p_now - interval '1 hour')
   where status = 'quoted' and d between 4 and 24 and demo_dash_rand('acc:' || seed) < 0.35;
  update demo_lead set job_outcome = 'lost',
         outcome_at = least(status_at + interval '10 days', p_now - interval '1 hour'),
         lost_reason = (array['Went with a cheaper company', 'Handled it themselves', 'Moving out this spring'])
                       [1 + (abs(hashtext('lr:' || seed)) % 3)]
   where status = 'quoted' and job_outcome is null and d > 30 and demo_dash_rand('lost:' || seed) < 0.5;
  -- Booked reactivation visits count as won work (revenue booked).
  update demo_lead set job_outcome = 'won', outcome_at = booked_at where source = 'revived' and status = 'booked';

  -- Everything serviced is paid, except the three newest generated jobs
  -- (open invoices for the Command Center's money-owed list).
  update demo_lead set paid = true
   where status = 'serviced'
     and id not in (select id from demo_lead where status = 'serviced' and source <> 'revived' and id <> c_jordan
                     order by status_at desc limit 3);

  insert into public.client_leads (
    id, session_id, name, phone, city, service, source, referrer_name, score, status,
    quote_cents, contacted, after_hours, first_reply_seconds, created_at, status_updated_at,
    handler, handler_changed_at, job_outcome, outcome_at, job_value_cents, lost_reason)
  select
    id, c_demo, name, phone, city, service, source,
    case when source = 'referral'
      then (array['Karen B.','Joe M.','Holly N.','Greg P.','Megan T.'])[1 + (abs(hashtext('ref:' || seed)) % 5)] end,
    50 + (abs(hashtext('sc:' || seed)) % 45),
    status, quote_cents, true,
    extract(hour from created_at at time zone c_tz) not between 8 and 17,
    frs, created_at, status_at,
    handler, case when handler = 'human' then created_at + interval '1 day' end,
    job_outcome, outcome_at,
    case when job_outcome = 'won' then quote_cents end,
    lost_reason
  from demo_lead;

  -- Recheck of (c) on the stored rows (NULL-safe): every demo lead must be
  -- is_test = false or the dashboard hides it.
  select count(*) into v_bad from public.client_leads
   where session_id = c_demo and is_test is distinct from false;
  if v_bad > 0 then
    raise exception 'refresh_demo_dash: % demo lead(s) evaluate is_test = true and would be hidden, refusing', v_bad;
  end if;

  -- Cash: full payment on paid jobs, 30% deposit on accepted quotes.
  insert into public.client_lead_payments (lead_id, session_id, amount_cents, paid_at)
  select id, c_demo, quote_cents,
         case when id = c_jordan then (v_thu + time '10:45') at time zone c_tz
              else least(status_at + make_interval(mins => (15 + floor(demo_dash_rand('pay:' || seed) * 600))::int),
                         p_now - interval '30 minutes') end
    from demo_lead where paid
  union all
  select id, c_demo, (quote_cents * 3 / 10), outcome_at
    from demo_lead where status = 'quoted' and job_outcome = 'won';

  -- -------------------------------------------------------------------------
  -- Conversation threads (Pipeline + live score). Templated, short.
  -- -------------------------------------------------------------------------
  insert into public.lead_messages (lead_id, session_id, direction, author, channel, body, created_at, source)
  select id, c_demo, 'outbound', 'agent', 'sms',
         case source
           when 'call'    then 'Hi, this is Bramblecrest Pest Control. Sorry we missed your call! What''s bugging you?'
           when 'revived' then 'Hi ' || split_part(name, ' ', 1) || ', it''s Bramblecrest Pest Control. It''s been '
                               || dormant_months || ' months since your last treatment. Want us to stop by?'
           else 'Hi ' || split_part(name, ' ', 1) || ', thanks for reaching out to Bramblecrest Pest Control about '
                || lower(service) || '. When works for a visit?'
         end,
         case when source = 'revived' then created_at - interval '50 minutes' else created_at + make_interval(secs => frs) end,
         case when source = 'revived' then 'cultivator' else 'fr' end
    from demo_lead where id not in (c_jordan, md5('mate-demo-lead:revived:1')::uuid)
  union all
  select id, c_demo, 'inbound', 'lead', 'sms',
         case when source = 'revived' then 'Yes please! What do you have open?'
              else (array['Yes please, how soon can you come out?', 'Mornings are best for me.',
                          'Can you do this week?', 'Great, what do you need from me?'])[1 + (abs(hashtext('rep:' || seed)) % 4)] end,
         case when source = 'revived' then created_at
              else least(created_at + make_interval(mins => (3 + floor(demo_dash_rand('rt:' || seed) * 40))::int), p_now - interval '5 minutes') end,
         'lead'
    from demo_lead
   where id not in (c_jordan, md5('mate-demo-lead:revived:1')::uuid) and created_at < p_now - interval '10 minutes'
     and (source = 'revived' or demo_dash_rand('replied:' || seed) < 0.75)
  union all
  select id, c_demo, 'outbound', 'agent', 'sms',
         'Hi ' || split_part(name, ' ', 1) || ', just checking in on your ' || lower(service) || ' quote. Any questions I can answer?',
         status_at + interval '2 days', 'cultivator'
    from demo_lead
   where status = 'quoted' and job_outcome is null and status_at + interval '2 days' < p_now;

  -- Jordan's thread, word for word from the story page.
  insert into public.lead_messages (lead_id, session_id, direction, author, channel, body, created_at, source)
  select c_jordan, c_demo, m.direction, m.author, 'sms', m.body, (m.day + m.at) at time zone c_tz, m.src
  from (values
    (v_thu - 8, time '16:47:47', 'outbound', 'agent', 'fr',         'Hi, this is Bramblecrest Pest Control. Sorry we missed your call! What''s bugging you?'),
    (v_thu - 8, time '16:52:00', 'inbound',  'lead',  'lead',       'Ants. All over the kitchen.'),
    (v_thu - 8, time '16:52:20', 'outbound', 'agent', 'fr',         'Ugh, sorry! House or apartment, and about how big?'),
    (v_thu - 8, time '16:55:10', 'inbound',  'lead',  'lead',       'House in Lehi, around 2,000 sq ft.'),
    (v_thu - 8, time '16:55:30', 'outbound', 'agent', 'fr',         'Got it. We can come Thu 9am or Fri 1pm. Want one?'),
    (v_thu - 6, time '10:05:00', 'outbound', 'agent', 'cultivator', 'Hi Jordan, still seeing ants? Thu 9am is still open.'),
    (v_thu - 4, time '10:05:00', 'outbound', 'agent', 'cultivator', 'Most kitchen ant jobs take one visit. Want us to swing by?'),
    (v_thu - 2, time '10:05:00', 'outbound', 'agent', 'cultivator', 'Last check-in, no pressure. Reply YES and we''ll lock it in.'),
    (v_thu - 1, time '18:32:00', 'inbound',  'lead',  'lead',       'Sorry, crazy week! Is Thursday still open?'),
    (v_thu - 1, time '18:32:30', 'outbound', 'agent', 'cultivator', 'It is! You''re booked: Thu 9:00 AM. Your tech is Sam.'),
    (v_thu - 1, time '18:34:00', 'inbound',  'lead',  'lead',       'Perfect, thank you!'),
    (v_thu - 1, time '18:34:20', 'outbound', 'agent', 'cultivator', 'We''ll text when Sam is on the way.'),
    (v_thu,     time '13:00:00', 'outbound', 'agent', 'system',     'Hope the ants are gone, Jordan! How did Sam do?'),
    (v_thu,     time '18:55:00', 'inbound',  'lead',  'lead',       '5 stars'),
    (v_thu,     time '18:55:20', 'outbound', 'agent', 'system',     'Thank you! Would you share that on Google? It helps a ton.')
  ) as m(day, at, direction, author, src, body);

  -- Dana's reactivation thread, word for word from the story page.
  insert into public.lead_messages (lead_id, session_id, direction, author, channel, body, created_at, source)
  select md5('mate-demo-lead:revived:1')::uuid, c_demo, m.direction, m.author, 'sms', m.body,
         ((v_today - 3) + m.at) at time zone c_tz, m.src
  from (values
    (time '11:20:00', 'outbound', 'agent', 'cultivator', 'Hi Dana, it''s Bramblecrest Pest Control. It''s been 14 months since your last treatment and spiders are moving in for winter. Want us to stop by?'),
    (time '12:10:00', 'inbound',  'lead',  'lead',       'Yes please! Is next Tuesday open?'),
    (time '12:16:00', 'outbound', 'agent', 'cultivator', 'It is. You''re booked Tue 10:00 AM. See you then, Dana!')
  ) as m(at, direction, author, src, body);

  -- -------------------------------------------------------------------------
  -- Reviews: about three in four finished jobs leave one, a day or two later.
  -- -------------------------------------------------------------------------
  create temp table demo_review on commit drop as
  select phone,
         case when demo_dash_rand('stars:' || seed) < 0.86 then 5 when demo_dash_rand('stars:' || seed) < 0.97 then 4 else 3 end as rating,
         name as author,
         status_at + make_interval(hours => (22 + floor(demo_dash_rand('rv:' || seed) * 30))::int) as created_at
    from demo_lead
   where status = 'serviced' and id <> c_jordan
     and demo_dash_rand('review:' || seed) < 0.75
     and status_at + make_interval(hours => (22 + floor(demo_dash_rand('rv:' || seed) * 30))::int) < p_now
  union all
  select c_jordan_phone, 5, 'Jordan Ellis', (v_thu + time '19:10') at time zone c_tz;

  insert into public.client_reviews (session_id, rating, author, created_at)
  select c_demo, rating, author, created_at from demo_review;

  -- -------------------------------------------------------------------------
  -- Calendar: visits for booked leads, scheduled jobs for accepted quotes,
  -- and finished jobs from the last six weeks.
  -- -------------------------------------------------------------------------
  insert into public.client_appointments (session_id, customer_name, service, price_cents, starts_at)
  select c_demo, name, service, quote_cents,
         (((booked_at at time zone c_tz)::date + 1 + (abs(hashtext('ed:' || seed)) % 3))
           + make_interval(hours => 8 + (abs(hashtext('eh:' || seed)) % 8))) at time zone c_tz
    from demo_lead where status = 'booked' and id <> md5('mate-demo-lead:revived:1')::uuid
  union all
  select c_demo, name, service, quote_cents,
         ((v_today + 1 + (abs(hashtext('jd:' || seed)) % 12)) + time '09:00') at time zone c_tz
    from demo_lead where status = 'quoted' and job_outcome = 'won'
  union all
  select c_demo, name, service, quote_cents,
         (((status_at at time zone c_tz)::date) + make_interval(hours => 8 + (abs(hashtext('sh:' || seed)) % 6))) at time zone c_tz
    from demo_lead where status = 'serviced' and status_at > p_now - interval '42 days' and id <> c_jordan
  union all
  select c_demo, 'Jordan Ellis', 'General pest', 34900, (v_thu + time '09:00') at time zone c_tz
  union all
  select c_demo, 'Dana W.', 'Spider', 28900, (v_tue + time '10:00') at time zone c_tz;

  -- -------------------------------------------------------------------------
  -- Agent activity. Every line is derived from a lead or a review above,
  -- except reactivation outreach (texts to past customers who are not leads),
  -- replies that have not booked yet, and four missed calls that never turned
  -- into a lead.
  -- -------------------------------------------------------------------------
  insert into public.client_events (session_id, agent, kind, message, created_at, lead_key)
  -- First Responder: missed calls rescued, and every first text back.
  select c_demo, 'first_responder', 'missed_call', 'Missed call from ' || name || ', rescued by text',
         created_at, right(phone, 10)
    from demo_lead where source = 'call'
  union all
  select c_demo, 'first_responder', 'reply', 'Texted ' || name || ' back in ' || frs || 's',
         created_at + make_interval(secs => frs), right(phone, 10)
    from demo_lead where source <> 'revived'
  union all
  select c_demo, 'first_responder', 'missed_call',
         'Missed call from (385) 555-01' || (90 + g) || ', texted back',
         ((v_today - (array[5, 17, 33, 51])[g]) + time '13:20') at time zone c_tz,
         '38555501' || (90 + g)
    from generate_series(1, 4) g
  union all
  -- Cultivator: bookings and follow-ups until they decide.
  select c_demo, 'cultivator', 'booked',
         case when id = c_jordan then 'Booked Jordan Ellis for Thu 9:00 AM'
              else 'Booked ' || name || ' for ' || lower(service) end,
         booked_at, right(phone, 10)
    from demo_lead where booked_at is not null and source <> 'revived'
  union all
  select c_demo, 'cultivator', 'follow_up', 'Followed up with ' || name || ' on their ' || lower(service) || ' quote',
         status_at + make_interval(days => f), right(phone, 10)
    from demo_lead, generate_series(2, 14, 4) f
   where status = 'quoted'
     and status_at + make_interval(days => f) < least(coalesce(outcome_at, p_now), p_now)
  union all
  select c_demo, 'cultivator', 'follow_up', 'Checked back in with ' || name,
         created_at + make_interval(days => f), right(phone, 10)
    from demo_lead, generate_series(1, 7, 3) f
   where status = 'open' and created_at + make_interval(days => f) < p_now
  union all
  select c_demo, 'cultivator', 'follow_up', 'Followed up with Jordan Ellis about the ants',
         ((v_thu - b) + time '10:05') at time zone c_tz, '8015550142'
    from unnest(array[6, 4, 2]) b
  union all
  -- Reactivator: one campaign to 240 past customers over the last 30 days,
  -- 31 replies (the 9 who rebooked plus 22 still deciding), 9 rebookings.
  select c_demo, 'reactivator', 'outreach',
         'Texted a past customer, quiet ' || (13 + (abs(hashtext('dm:' || dd || ':' || j)) % 18)) || ' months',
         ((v_today - dd) + make_interval(hours => 10, mins => j * 7)) at time zone c_tz, null
    from generate_series(1, 30) dd, generate_series(1, 8) j
  union all
  select c_demo, 'reactivator', 'replied', name || ' replied after ' || dormant_months || ' months',
         created_at, right(phone, 10)
    from demo_lead where source = 'revived'
  union all
  select c_demo, 'reactivator', 'replied',
         (array['Paige A.','Omar F.','Scott W.','Derek F.','Jenny F.','Kelsey N.','Victor A.','Erin C.',
                'Spencer H.','Alicia G.','Monica F.'])[1 + (g % 11)] || ' replied after ' || (13 + g % 15) || ' months',
         ((v_today - 1 - g) + time '14:40') at time zone c_tz, null
    from generate_series(1, 22) g
  union all
  select c_demo, 'reactivator', 'rebooked', name || ' rebooked after ' || dormant_months || ' months',
         booked_at, right(phone, 10)
    from demo_lead where source = 'revived'
  union all
  -- Reputation Builder: a review ask after every finished job, plus the reviews.
  select c_demo, 'reputation', 'review_request', 'Asked ' || name || ' for a Google review',
         case when id = c_jordan then (v_thu + time '13:00') at time zone c_tz
              else status_at + interval '20 hours' end,
         right(phone, 10)
    from demo_lead
   where status = 'serviced' and (id = c_jordan or status_at + interval '20 hours' < p_now)
  union all
  select c_demo, 'reputation', 'review', 'New ' || rating || '-star review from ' || author, created_at,
         right(phone, 10)
    from demo_review;

  -- -------------------------------------------------------------------------
  -- Summary rows, counted from the rows above.
  -- -------------------------------------------------------------------------
  -- The 240 contacted are the over-a-year groups of a 612-customer list.
  insert into public.client_reactivation (
    session_id, pool_size, contacted, replied, rebooked, recovered_cents,
    dormancy_3_6mo, dormancy_6_12mo, dormancy_1_2yr, dormancy_2yr_plus, updated_at)
  select c_demo, 612,
    (select count(*) from public.client_events where session_id = c_demo and agent = 'reactivator' and kind = 'outreach'),
    (select count(*) from public.client_events where session_id = c_demo and agent = 'reactivator' and kind = 'replied'),
    (select count(*) from demo_lead where source = 'revived'),
    (select coalesce(sum(quote_cents), 0) from demo_lead where source = 'revived' and job_outcome = 'won'),
    148, 224, 158, 82, p_now;

  insert into public.client_reactivation_wins (session_id, customer_name, dormant_months, won_cents, state, created_at)
  select c_demo, name, dormant_months, quote_cents, 'won', created_at
    from demo_lead where source = 'revived';

  insert into public.client_reputation (
    session_id, jobs_done, rate_asks, rated_45, on_google, refer_asks,
    referrals_in, referrals_closed, referrals_lost, referral_revenue_cents, avg_rating, updated_at)
  select c_demo,
    (select count(*) from demo_lead where status = 'serviced'),
    (select count(*) from public.client_events where session_id = c_demo and kind = 'review_request'),
    (select count(*) from demo_review where rating >= 4),
    (select count(*) from demo_review),
    (select count(*) from demo_review where rating >= 4),
    (select count(*) from demo_lead where source = 'referral'),
    (select count(*) from demo_lead where source = 'referral' and job_outcome = 'won'),
    (select count(*) from demo_lead where source = 'referral' and job_outcome = 'lost'),
    (select coalesce(sum(quote_cents), 0) from demo_lead where source = 'referral' and job_outcome = 'won'),
    (select round(avg(rating)::numeric, 2) from demo_review),
    p_now;

  -- Meta ads: today's pull, two campaigns, leads = the meta-sourced leads of
  -- the last 30 days for that campaign's services.
  insert into public.ad_metrics (session_id, platform, campaign_id, campaign_name, spend_cents,
                                 impressions, clicks, leads, cpl_cents, date_pulled, raw)
  select c_demo, 'meta', c.campaign_id, c.campaign_name,
         c.leads * c.cpl, (c.leads * c.cpl) / 100 * 1000 / 18, (c.leads * c.cpl) / 100 * 1000 / 18 * 14 / 1000,
         c.leads, c.cpl, (p_now at time zone 'UTC')::date, '{}'::jsonb
  from (
    select 'demo-home-pest-utah-county' as campaign_id, 'Home pest control, Utah County' as campaign_name, 2350 as cpl,
           greatest(1, (select count(*) from demo_lead where source = 'meta' and service <> 'Termite' and created_at > p_now - interval '30 days'))::int as leads
    union all
    select 'demo-termite-inspection', 'Free termite inspection', 3875,
           greatest(1, (select count(*) from demo_lead where source = 'meta' and service = 'Termite' and created_at > p_now - interval '30 days'))::int
  ) c;

  -- QuickBooks snapshot. Month to date from the 5th; before that, last month in
  -- full (the card labels it with its own month) so it never reads $0.
  if v_since_month >= interval '4 days' then
    v_qb_start := v_month_start;
    v_qb_end := p_now;
  else
    v_qb_start := date_trunc('month', v_month_start - interval '1 day', 'UTC');
    v_qb_end := v_month_start;
  end if;
  -- Recurring quarterly service plans, which never come through a new lead.
  v_other_cents := (extract(epoch from (v_qb_end - v_qb_start)) / 86400.0 * 145000)::bigint;

  insert into public.qb_metrics (session_id, period, period_start, period_end, revenue_cents, expenses_cents,
                                 ar_cents, invoices_outstanding, collected_cents, date_pulled, raw, synced_at)
  select c_demo,
    to_char(v_qb_start at time zone 'UTC', 'YYYY-MM'),
    (v_qb_start at time zone 'UTC')::date,
    ((v_qb_end - interval '1 second') at time zone 'UTC')::date,
    (rev.cents + v_other_cents)::int,
    ((rev.cents + v_other_cents) * 58 / 100)::int,
    (ar.cents + v_other_cents / 12)::int,
    (ar.n + 6)::int,
    (col.cents + v_other_cents * 11 / 12)::int,
    (p_now at time zone 'UTC')::date, '{}'::jsonb, p_now
  from
    (select coalesce(sum(quote_cents), 0) as cents from demo_lead
      where status = 'serviced' and status_at >= v_qb_start and status_at < v_qb_end) rev,
    (select coalesce(sum(quote_cents), 0) as cents, count(*) as n from demo_lead
      where status = 'serviced' and not paid) ar,
    (select coalesce(sum(amount_cents), 0) as cents from public.client_lead_payments
      where session_id = c_demo and paid_at >= v_qb_start and paid_at < v_qb_end) col;

  select jsonb_build_object(
    'leads',        (select count(*) from public.client_leads where session_id = c_demo),
    'serviced',     (select count(*) from public.client_leads where session_id = c_demo and status = 'serviced'),
    'events',       (select count(*) from public.client_events where session_id = c_demo),
    'reviews',      (select count(*) from public.client_reviews where session_id = c_demo),
    'appointments', (select count(*) from public.client_appointments where session_id = c_demo),
    'messages',     (select count(*) from public.lead_messages where session_id = c_demo),
    'payments',     (select count(*) from public.client_lead_payments where session_id = c_demo)
  ) into v_summary;
  return v_summary;
end;
$$;

-- Owner only (postgres, which pg_cron runs as). No API role may call either.
revoke execute on function public.demo_dash_rand(text) from public, anon, authenticated, service_role;
revoke execute on function public.refresh_demo_dash(timestamptz) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Schedule: replace the old daily date roll with an hourly rebuild
-- ---------------------------------------------------------------------------
-- The old job must go: it shifts every demo timestamp forward a day, which
-- would push this data into the future. cron.schedule upserts by name.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'demo-dash-date-roll') then
      perform cron.unschedule('demo-dash-date-roll');
    end if;
    perform cron.schedule('demo-dash-refresh', '7 * * * *', 'select public.refresh_demo_dash()');
  end if;
end
$$;

-- First fill, so the demo is right the moment this is applied.
select public.refresh_demo_dash();
