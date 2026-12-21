-- 0027-demo-snapshot.sql: READ-ONLY. Run BEFORE applying 0027.
--
-- Returns one jsonb document holding everything 0027 replaces for the public
-- demo session (b7573135): the session fields it sets, the old pg_cron job
-- demo-dash-date-roll (its SQL is in no repo), and every row 0027 deletes,
-- with exactly the same scope (lead children only where both the lead and
-- the child belong to the demo session). Save the output to a local file
-- outside any repo: it holds the old ad_metrics row, which is a real
-- client's campaign. A restore from it is manual (0027_demo_dash_refresh.RUNBOOK.md).
--
-- Contains no psql meta-commands, so it runs through psql-verified --file.
with demo as (select 'b7573135-d4ec-43bb-bf33-a1d365739784'::uuid as id),
     demo_leads as (select l.id from public.client_leads l, demo where l.session_id = demo.id)
select jsonb_build_object(
  'kind', 'mate-demo-snapshot-0027',
  'taken_at', now(),
  'session_id', (select id from demo),
  'session', (select jsonb_build_object('agent_enabled', s.agent_enabled,
                                        'operator_phone', s.operator_phone,
                                        'collected', s.collected,
                                        'is_demo', s.is_demo)
                from public.onboarding_sessions s, demo where s.id = demo.id),
  'cron', (select to_jsonb(j) from (select jobname, schedule, command, active
                                      from cron.job where jobname = 'demo-dash-date-roll') j),
  'rows', jsonb_build_object(
    'client_leads', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.client_leads t, demo where t.session_id = demo.id),
    'lead_messages', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.lead_messages t, demo
                       where t.session_id = demo.id and t.lead_id in (select id from demo_leads)),
    'lead_postcall', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.lead_postcall t, demo
                       where t.session_id = demo.id and t.lead_id in (select id from demo_leads)),
    'client_lead_payments', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.client_lead_payments t, demo
                       where t.session_id = demo.id and t.lead_id in (select id from demo_leads)),
    'client_events', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.client_events t, demo where t.session_id = demo.id),
    'client_appointments', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.client_appointments t, demo where t.session_id = demo.id),
    'client_reactivation', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.client_reactivation t, demo where t.session_id = demo.id),
    'client_reactivation_wins', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.client_reactivation_wins t, demo where t.session_id = demo.id),
    'client_reputation', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.client_reputation t, demo where t.session_id = demo.id),
    'client_reviews', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.client_reviews t, demo where t.session_id = demo.id),
    'client_incidents', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.client_incidents t, demo where t.session_id = demo.id),
    'ad_metrics', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.ad_metrics t, demo where t.session_id = demo.id),
    'qb_metrics', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.qb_metrics t, demo where t.session_id = demo.id)
  )
) as snapshot;
