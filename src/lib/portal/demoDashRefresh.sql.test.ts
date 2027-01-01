// @vitest-environment node
//
// Executes migration 0027 (supabase/migrations/0027_demo_dash_refresh.sql),
// whole file as written, in a real Postgres (PGlite, in-process), then calls
// public.refresh_demo_dash() at several clock values and checks the rebuilt
// demo dataset, the blast-radius guards and the privileges.
//
// Nothing here touches a network database. The schema is built from:
//   * this repo's own migrations, executed as written: 0005 + 0007 (ad_metrics),
//     0009 (qb_metrics), 0021 (outcome columns, the payments ledger and its
//     guards), 0023 + 0024 (source check, lead_messages.source), and the
//     operator-number trigger section of 0010;
//   * a hand-written stand-in for the amos-repo tables (amos migrations 016,
//     019, 021, 024, 025, 027, 028, 030, 032 and this repo's 0010 / 0011 /
//     0012 / 0013 / 0015 column additions): live column names, types,
//     CHECKs, unique keys and foreign keys of exactly the tables 0027 reads or
//     writes. is_test is GENERATED with the amos 032 shape. The founder's own
//     number is kept out of the repo: the stand-in +18010000001 takes its slot
//     next to the reseller tester phone already in 0011.
//   * a stub `cron` schema (pg_cron is not available in PGlite): cron.job,
//     cron.schedule (upsert by name) and cron.unschedule, plus a pg_extension
//     row named pg_cron so 0027 takes its cron branch.
//
// A second, fake tenant (555-02xx numbers, its own session) has a row in
// every table 0027 clears, including children of its leads; its rows are
// dumped in full before and after every run and compared byte for byte.
//
// Only invented data is seeded.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { DEMO_SESSION_ID } from './demo';
import { buildDemoContext, loadDemoLeads } from '@/lib/assistant/demoContext';
import { applySort, partitionByRecency } from '@/components/dash/leads/leadsControls';
import { SOURCE_LABELS } from '@/lib/metrics/colors';
import { pipelineTotals, type Lead } from '@/lib/metrics/leads';
import { speedStats } from '@/lib/metrics/speed';
import { summarizeReturn, type SourceRevenueRow } from '@/lib/metrics/revenue';
import { createFakeDb } from '@/test/fakeSupabase';

const mig = (f: string) => readFileSync(path.join(process.cwd(), 'supabase/migrations', f), 'utf8');
const M0027 = mig('0027_demo_dash_refresh.sql');

// The operator-number trigger (section 4 of 0010), taken from 0010's text.
const M0010 = mig('0010_pipeline_status.sql');
const BLOCK_OPERATOR = (() => {
  const start = M0010.indexOf('create or replace function public.block_operator_as_lead()');
  const endMarker = 'for each row execute function public.block_operator_as_lead();';
  const end = M0010.indexOf(endMarker);
  if (start < 0 || end < 0) throw new Error('0010 operator trigger section not found');
  return M0010.slice(start, end + endMarker.length);
})();

const DEMO = DEMO_SESSION_ID;
const OTHER = '00000000-0000-4000-8000-0000000000b2';
// amos 032 shape: two tester phones. Reseller (already in 0011) + stand-in.
const TESTER_PHONES = ['+13852939577', '+18010000001'];
const isTestExpr = (phones: string[]) =>
  `coalesce(phone, '') in (${phones.map(p => `'${p}'`).join(', ')})`;

// The 13 tables 0027 clears.
const CLEARED = [
  'client_leads', 'lead_messages', 'lead_postcall', 'client_lead_payments',
  'client_events', 'client_appointments', 'client_reactivation', 'client_reactivation_wins',
  'client_reputation', 'client_reviews', 'client_incidents', 'ad_metrics', 'qb_metrics',
] as const;

const BASE_SCHEMA = `
  set timezone = 'UTC';
  create role anon; create role authenticated; create role service_role;
  grant usage on schema public to anon, authenticated, service_role;
  -- Supabase's stock default privileges: API roles get everything created in
  -- public, functions included. 0027 must take EXECUTE back itself.
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;

  -- amos 016 + is_demo + agent fields (+ 0022)
  create table public.onboarding_sessions (
    id uuid primary key default gen_random_uuid(),
    reseller_key text,
    mate_name text,
    website_url text,
    brand jsonb default '{}'::jsonb,
    collected jsonb default '{}'::jsonb,
    step text default 'website',
    status text default 'in_progress',
    messages jsonb default '[]'::jsonb,
    created_at timestamptz default now(),
    updated_at timestamptz default now(),
    is_demo boolean not null default false,
    agent_enabled boolean not null default true,
    operator_phone text,
    is_practice boolean not null default false
  );

  -- amos 019 / 020 / 022 / 024 / 028 / 032, this repo's 0010 status check
  create table public.client_leads (
    id uuid primary key default gen_random_uuid(),
    session_id uuid not null references public.onboarding_sessions(id) on delete cascade,
    name text,
    phone text,
    city text,
    service text,
    source text not null default 'text',
    referrer_name text,
    score int check (score between 0 and 100),
    status text not null default 'open',
    quote_cents bigint,
    contacted boolean not null default false,
    after_hours boolean not null default false,
    first_reply_seconds int,
    created_at timestamptz not null default now(),
    status_updated_at timestamptz,
    capi_pushed_at timestamptz,
    capi_event_id text,
    capi_event_name text,
    handler text not null default 'agent' check (handler in ('agent','human')),
    handler_changed_at timestamptz,
    handler_changed_by text,
    email text,
    address text,
    is_test boolean generated always as (${isTestExpr(TESTER_PHONES)}) stored,
    constraint client_leads_quote_cents_nonnegative check (quote_cents >= 0),
    constraint client_leads_status_check
      check (status = any (array['open'::text, 'booked'::text, 'quoted'::text, 'serviced'::text])),
    constraint client_leads_session_phone_key unique (session_id, phone)
  );
  create function public.set_client_leads_status_updated_at() returns trigger language plpgsql as $$
  begin
    if new.status is distinct from old.status then new.status_updated_at := now(); end if;
    return new;
  end $$;
  create trigger trg_client_leads_status_ts before update on public.client_leads
    for each row execute function public.set_client_leads_status_updated_at();

  -- amos 021 (+ 0013 / 0015 / 0012)
  create table public.client_events (
    id uuid primary key default gen_random_uuid(),
    session_id uuid not null references public.onboarding_sessions(id) on delete cascade,
    agent text not null default 'first_responder'
      check (agent in ('first_responder','reactivator','cultivator','reputation')),
    kind text not null,
    message text not null,
    created_at timestamptz not null default now(),
    source_key text,
    lead_key text
  );
  create unique index client_events_source_key_uq on public.client_events (source_key);
  create table public.client_appointments (
    id uuid primary key default gen_random_uuid(),
    session_id uuid not null references public.onboarding_sessions(id) on delete cascade,
    customer_name text,
    service text,
    price_cents bigint check (price_cents >= 0),
    starts_at timestamptz not null,
    created_at timestamptz not null default now(),
    google_event_id text
  );
  create unique index client_appointments_session_google_event_uq
    on public.client_appointments (session_id, google_event_id);
  create table public.client_reactivation (
    session_id uuid primary key references public.onboarding_sessions(id) on delete cascade,
    pool_size int not null default 0,
    contacted int not null default 0,
    replied int not null default 0,
    rebooked int not null default 0,
    recovered_cents bigint not null default 0 check (recovered_cents >= 0),
    dormancy_3_6mo int not null default 0,
    dormancy_6_12mo int not null default 0,
    dormancy_1_2yr int not null default 0,
    dormancy_2yr_plus int not null default 0,
    updated_at timestamptz not null default now()
  );
  create table public.client_reactivation_wins (
    id uuid primary key default gen_random_uuid(),
    session_id uuid not null references public.onboarding_sessions(id) on delete cascade,
    customer_name text not null,
    dormant_months int,
    won_cents bigint check (won_cents >= 0),
    state text not null default 'won' check (state in ('won','replied')),
    created_at timestamptz not null default now()
  );
  create table public.client_reputation (
    session_id uuid primary key references public.onboarding_sessions(id) on delete cascade,
    jobs_done int not null default 0,
    rate_asks int not null default 0,
    rated_45 int not null default 0,
    on_google int not null default 0,
    refer_asks int not null default 0,
    referrals_in int not null default 0,
    referrals_closed int not null default 0,
    referrals_lost int not null default 0,
    referral_revenue_cents bigint not null default 0 check (referral_revenue_cents >= 0),
    avg_rating numeric(3,2),
    updated_at timestamptz not null default now()
  );
  create table public.client_reviews (
    id uuid primary key default gen_random_uuid(),
    session_id uuid not null references public.onboarding_sessions(id) on delete cascade,
    rating int not null check (rating between 1 and 5),
    author text,
    created_at timestamptz not null default now()
  );
  create table public.client_incidents (
    id uuid primary key default gen_random_uuid(),
    session_id uuid not null references public.onboarding_sessions(id) on delete cascade,
    severity text not null check (severity in ('warning','critical')),
    message text not null,
    started_at timestamptz not null default now(),
    resolved_at timestamptz
  );

  -- amos 025 (+ 0011 source_key; 0024 adds source)
  create table public.lead_messages (
    id uuid primary key default gen_random_uuid(),
    lead_id uuid not null references public.client_leads(id) on delete cascade,
    session_id uuid not null references public.onboarding_sessions(id) on delete cascade,
    direction text not null check (direction in ('inbound','outbound')),
    author text not null check (author in ('lead','agent','human','system')),
    channel text not null default 'sms' check (channel in ('sms','call_note','system')),
    body text not null,
    created_at timestamptz not null default now(),
    source_key text
  );

  -- amos 027 + 030 (lead_id nullable), this repo's 0010 created_by_fire
  create table public.lead_postcall (
    id uuid primary key default gen_random_uuid(),
    lead_id uuid references public.client_leads(id) on delete cascade,
    session_id uuid not null references public.onboarding_sessions(id) on delete cascade,
    status text not null default 'awaiting' check (status in ('awaiting','resolved','expired')),
    choice text check (choice in ('1','2','3','4')),
    opened_at timestamptz not null default now(),
    resolved_at timestamptz,
    created_by_fire boolean not null default false,
    kind text not null default 'call' check (kind in ('call','quote')),
    jc_conversation_id uuid,
    reask_at timestamptz,
    notes text
  );

  alter role service_role bypassrls;
`;

// pg_cron stand-in. Only what 0027 (and the runbook) uses.
const CRON_STUB = `
  create schema cron;
  create table cron.job (
    jobid bigserial primary key,
    schedule text not null,
    command text not null,
    nodename text not null default 'localhost',
    nodeport int not null default 5432,
    database text not null default 'postgres',
    username text not null default 'postgres',
    active boolean not null default true,
    jobname text unique
  );
  create function cron.schedule(job_name text, schedule text, command text) returns bigint
  language plpgsql as $$
  declare v_id bigint;
  begin
    insert into cron.job (jobname, schedule, command) values (job_name, schedule, command)
    on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command
    returning jobid into v_id;
    return v_id;
  end $$;
  create function cron.unschedule(job_name text) returns boolean
  language plpgsql as $$
  begin
    delete from cron.job where jobname = job_name;
    if not found then raise exception 'could not find valid entry for job ''%''', job_name; end if;
    return true;
  end $$;
  -- Make 0027's "exists (select 1 from pg_extension where extname = 'pg_cron')" true.
  set allow_system_table_mods = on;
  insert into pg_catalog.pg_extension (oid, extname, extowner, extnamespace, extrelocatable, extversion)
  values (999001, 'pg_cron', 10, 'pg_catalog'::regnamespace, false, '1.6');
  reset allow_system_table_mods;
  -- The old live job (its SQL was never committed; a stand-in body) and an
  -- unrelated job that must survive.
  select cron.schedule('demo-dash-date-roll', '5 8 * * *', 'select 1 /* old date roll stand-in */');
  select cron.schedule('other-tenant-nightly', '0 3 * * *', 'select 2');
`;

// The fake second tenant: one row (or more) in every table 0027 clears.
const SEED_OTHER = `
  insert into public.onboarding_sessions (id, mate_name, collected, is_demo, agent_enabled, operator_phone)
  values ('${OTHER}', 'Other Mate', '{"company": {"name": "Gopher Hollow Lawn"}}', false, true, '+18015550299');

  insert into public.client_leads (id, session_id, name, phone, city, service, source, status, quote_cents,
    first_reply_seconds, created_at, status_updated_at, job_outcome, outcome_at, job_value_cents)
  values
    ('00000000-0000-4000-8000-00000000b001', '${OTHER}', 'Zed Q.', '+18015550201', 'Orem', 'Aeration', 'call', 'serviced', 12000,
      30, '2026-11-02T16:00:00Z', '2026-11-05T18:00:00Z', 'won', '2026-11-05T18:00:00Z', 12000),
    ('00000000-0000-4000-8000-00000000b002', '${OTHER}', 'Yolanda P.', '+18015550202', 'Provo', 'Mowing', 'text', 'open', 5000,
      12, '2026-12-01T16:00:00Z', null, null, null, null),
    -- A future-dated row of its own: 0027 must leave it exactly as it is.
    ('00000000-0000-4000-8000-00000000b003', '${OTHER}', 'Xavier O.', '+13855550203', 'Lehi', 'Mowing', 'meta', 'booked', 7000,
      8, '2026-12-10T16:00:00Z', '2099-01-01T00:00:00Z', null, null, null);

  insert into public.client_lead_payments (id, lead_id, session_id, amount_cents, paid_at, created_at)
  values ('00000000-0000-4000-8000-00000000b101', '00000000-0000-4000-8000-00000000b001', '${OTHER}', 12000, '2026-11-06T18:00:00Z', '2026-11-06T18:00:00Z'),
         ('00000000-0000-4000-8000-00000000b102', '00000000-0000-4000-8000-00000000b001', '${OTHER}', -2000, '2026-11-09T18:00:00Z', '2026-11-09T18:00:00Z');
  insert into public.lead_messages (id, lead_id, session_id, direction, author, body, created_at, source)
  values ('00000000-0000-4000-8000-00000000b201', '00000000-0000-4000-8000-00000000b001', '${OTHER}', 'outbound', 'agent', 'Hi Zed', '2026-11-02T16:00:30Z', 'fr'),
         ('00000000-0000-4000-8000-00000000b202', '00000000-0000-4000-8000-00000000b001', '${OTHER}', 'inbound', 'lead', 'Hi back', '2026-11-02T16:05:00Z', 'lead');
  insert into public.lead_postcall (id, lead_id, session_id, status, opened_at)
  values ('00000000-0000-4000-8000-00000000b301', '00000000-0000-4000-8000-00000000b002', '${OTHER}', 'awaiting', '2026-12-01T16:10:00Z');
  insert into public.client_events (id, session_id, agent, kind, message, created_at, lead_key)
  values ('00000000-0000-4000-8000-00000000b401', '${OTHER}', 'first_responder', 'reply', 'Texted Zed Q. back in 30s', '2026-11-02T16:00:30Z', '8015550201');
  insert into public.client_appointments (id, session_id, customer_name, service, price_cents, starts_at, created_at)
  values ('00000000-0000-4000-8000-00000000b501', '${OTHER}', 'Xavier O.', 'Mowing', 7000, '2099-01-02T16:00:00Z', '2026-12-10T16:00:00Z');
  insert into public.client_reactivation (session_id, pool_size, contacted, replied, rebooked, recovered_cents, updated_at)
  values ('${OTHER}', 50, 10, 2, 1, 9000, '2026-12-01T00:00:00Z');
  insert into public.client_reactivation_wins (id, session_id, customer_name, dormant_months, won_cents, created_at)
  values ('00000000-0000-4000-8000-00000000b601', '${OTHER}', 'Wanda N.', 14, 9000, '2026-12-01T00:00:00Z');
  insert into public.client_reputation (session_id, jobs_done, rate_asks, rated_45, on_google, avg_rating, updated_at)
  values ('${OTHER}', 3, 3, 2, 2, 4.50, '2026-12-01T00:00:00Z');
  insert into public.client_reviews (id, session_id, rating, author, created_at)
  values ('00000000-0000-4000-8000-00000000b701', '${OTHER}', 4, 'Zed Q.', '2026-11-07T00:00:00Z');
  insert into public.client_incidents (id, session_id, severity, message, started_at)
  values ('00000000-0000-4000-8000-00000000b801', '${OTHER}', 'warning', 'Calendar token expiring', '2026-12-01T00:00:00Z');
  insert into public.ad_metrics (id, session_id, platform, campaign_id, campaign_name, spend_cents, leads, cpl_cents, date_pulled, created_at)
  values ('00000000-0000-4000-8000-00000000b901', '${OTHER}', 'meta', 'other-c1', 'Spring lawn', 10000, 4, 2500, '2026-12-01', '2026-12-01T00:00:00Z');
  insert into public.qb_metrics (id, session_id, period, revenue_cents, collected_cents, date_pulled, synced_at, created_at)
  values ('00000000-0000-4000-8000-00000000ba01', '${OTHER}', '2026-12', 50000, 40000, '2026-12-01', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');
`;

// The stale demo state 0027 replaces: future-dated stamps, a leftover ad row
// from another trade, a refund (so the payment delete guard is exercised),
// and Jordan's phone already taken (the unique key forces delete-then-insert).
const SEED_STALE_DEMO = `
  insert into public.onboarding_sessions (id, mate_name, brand, collected, is_demo, agent_enabled, operator_phone)
  values ('${DEMO}', 'Mate', '{"primary": "#e14d1a"}', '{"company": {"name": "Old Demo Co", "city": "Orem"}}', true, false, null);
  insert into public.client_leads (id, session_id, name, phone, service, source, status, quote_cents, created_at, status_updated_at, job_outcome, outcome_at, job_value_cents)
  values ('00000000-0000-4000-8000-00000000d001', '${DEMO}', 'Old Lead', '+18015550142', 'Old paving job', 'call', 'serviced', 50000,
          '2026-07-01T00:00:00Z', '2099-01-04T00:00:00Z', 'won', '2099-01-04T00:00:00Z', 50000);
  insert into public.client_lead_payments (lead_id, session_id, amount_cents, paid_at)
  values ('00000000-0000-4000-8000-00000000d001', '${DEMO}', 50000, '2026-07-02T00:00:00Z'),
         ('00000000-0000-4000-8000-00000000d001', '${DEMO}', -10000, '2026-07-03T00:00:00Z');
  insert into public.lead_messages (lead_id, session_id, direction, author, body, created_at)
  values ('00000000-0000-4000-8000-00000000d001', '${DEMO}', 'outbound', 'agent', 'Old asphalt text', '2099-01-04T00:00:00Z');
  insert into public.lead_postcall (lead_id, session_id) values ('00000000-0000-4000-8000-00000000d001', '${DEMO}');
  insert into public.client_events (session_id, agent, kind, message, created_at)
  values ('${DEMO}', 'first_responder', 'reply', 'Old paving event', '2099-01-04T00:00:00Z');
  insert into public.client_appointments (session_id, customer_name, service, price_cents, starts_at)
  values ('${DEMO}', 'Old Lead', 'Old paving job', 50000, '2099-01-04T00:00:00Z');
  insert into public.client_reactivation (session_id, pool_size, contacted, replied, rebooked, recovered_cents)
  values ('${DEMO}', 1, 1, 1, 1, 1);
  insert into public.client_reactivation_wins (session_id, customer_name, won_cents) values ('${DEMO}', 'Old Lead', 1);
  insert into public.client_reputation (session_id, jobs_done) values ('${DEMO}', 1);
  insert into public.client_reviews (session_id, rating, author) values ('${DEMO}', 2, 'Old asphalt reviewer');
  insert into public.client_incidents (session_id, severity, message) values ('${DEMO}', 'critical', 'Old incident');
  insert into public.ad_metrics (session_id, campaign_id, campaign_name, date_pulled)
  values ('${DEMO}', 'old-1', 'Old paving campaign', '2026-07-30');
  insert into public.qb_metrics (session_id, period, date_pulled) values ('${DEMO}', '2026-07', '2026-07-30');
`;

const open: PGlite[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});

/** A fresh database: schema, both tenants, the old cron job. 0027 not applied. */
async function freshDb(): Promise<PGlite> {
  const db = new PGlite();
  open.push(db);
  await db.exec(BASE_SCHEMA);
  await db.exec(BLOCK_OPERATOR);
  for (const f of ['0005_ad_metrics.sql', '0007_ad_metrics_platform.sql', '0009_qb_money.sql',
                   '0021_lead_job_outcome.sql', '0023_partner_channels_and_gates.sql', '0024_partner_attribution_rule.sql']) {
    await db.exec(mig(f));
  }
  await db.exec(CRON_STUB);
  await db.exec(SEED_OTHER);
  await db.exec(SEED_STALE_DEMO);
  return db;
}

async function applyMigration(db: PGlite) {
  await db.exec(M0027);
}

type Summary = Record<'leads' | 'serviced' | 'events' | 'reviews' | 'appointments' | 'messages' | 'payments', number>;

async function refresh(db: PGlite, pNow?: string): Promise<Summary> {
  const { rows } = pNow
    ? await db.query<{ s: Summary }>('select public.refresh_demo_dash($1::timestamptz) as s', [pNow])
    : await db.query<{ s: Summary }>('select public.refresh_demo_dash() as s');
  return rows[0].s;
}

async function one<T = Record<string, unknown>>(db: PGlite, sql: string, params: unknown[] = []): Promise<T> {
  const { rows } = await db.query<T>(sql, params);
  return rows[0];
}

/** Every row of a tenant in the cleared tables plus its session row, as text. */
async function dumpTenant(db: PGlite, sessionId: string): Promise<string> {
  const parts: string[] = [];
  for (const t of [...CLEARED, 'onboarding_sessions']) {
    const col = t === 'onboarding_sessions' ? 'id' : 'session_id';
    const { rows } = await db.query<{ r: string }>(
      `select row_to_json(x)::text as r from public.${t} x where ${col} = $1 order by 1`, [sessionId]);
    parts.push(`${t}:${rows.length}\n${rows.map(r => r.r).join('\n')}`);
  }
  return parts.join('\n');
}

async function dumpCron(db: PGlite): Promise<string> {
  const { rows } = await db.query<{ r: string }>(`select row_to_json(j)::text as r from cron.job j order by jobname`);
  return rows.map(r => r.r).join('\n');
}

const FORBIDDEN = /j\s*&\s*c|jeffery|jeffrey|swingin|pdw|asphalt|paving/i;

type Measured = {
  pNow: string; localToday: string; summary: Summary;
  futureStamps: number; futureAppointments: number; futureAppointmentsNotBooked: number;
  jobsThisMonth: number; revenueThisMonthCents: number;
  reactivation: { contacted: number; replied: number; rebooked: number; recovered_cents: number };
  reputation: Record<string, number | string | null>;
  ads: Array<{ campaign_id: string; leads: number; spend_cents: number }>;
  qb: Record<string, number | string>;
  jordan: { quote: number; service: string; apptLocal: string; apptDow: number; review: number; paid: number };
  hiddenDemoLeads: number;
};

/**
 * Every check that must hold after a run at pNow. Returns the measured values.
 */
async function verifyDemo(db: PGlite, pNow: string, summary: Summary): Promise<Measured> {
  const p = [DEMO, pNow];
  const localToday = (await one<{ d: string }>(db,
    `select to_char(($1::timestamptz at time zone 'America/Denver')::date, 'YYYY-MM-DD Dy') as d`, [pNow])).d;

  // --- Nothing future-dated, except upcoming appointments -----------------
  const cols = (await db.query<{ table_name: string; column_name: string; data_type: string }>(
    `select table_name, column_name, data_type from information_schema.columns
      where table_schema = 'public' and table_name = any($1::text[])
        and data_type in ('timestamp with time zone', 'date')
      order by 1, 2`, [CLEARED as unknown as string[]])).rows;
  expect(cols.length).toBeGreaterThan(20);
  let futureStamps = 0;
  const offenders: string[] = [];
  for (const c of cols) {
    if (c.table_name === 'client_appointments' && c.column_name === 'starts_at') continue;
    const bound = c.data_type === 'date' ? `($2::timestamptz at time zone 'UTC')::date` : `$2::timestamptz`;
    const n = (await one<{ n: number }>(db,
      `select count(*)::int as n from public.${c.table_name} where session_id = $1 and ${c.column_name} > ${bound}`, p)).n;
    if (n > 0) offenders.push(`${c.table_name}.${c.column_name}=${n}`);
    futureStamps += n;
  }
  expect(offenders, `future-dated demo stamps at ${pNow}`).toEqual([]);

  const appt = await one<{ future: number; not_booked: number }>(db, `
    select count(*)::int as future,
           count(*) filter (where not exists (
             select 1 from public.client_leads l
              where l.session_id = a.session_id and l.name = a.customer_name and l.service = a.service
                and l.quote_cents = a.price_cents
                and (l.status = 'booked' or (l.status = 'quoted' and l.job_outcome = 'won'))))::int as not_booked
      from public.client_appointments a where a.session_id = $1 and a.starts_at > $2::timestamptz`, p);
  if (appt.not_booked > 0) {
    const detail = (await db.query(`
      select a.customer_name, a.service, a.price_cents, a.starts_at,
             (select json_agg(json_build_object('status', l.status, 'outcome', l.job_outcome, 'status_at', l.status_updated_at, 'created', l.created_at))
                from public.client_leads l where l.session_id = a.session_id and l.name = a.customer_name
                 and l.service = a.service and l.quote_cents = a.price_cents) as leads
        from public.client_appointments a where a.session_id = $1 and a.starts_at > $2::timestamptz`, p)).rows;
    expect.fail(`future appointments for work that is not upcoming at ${pNow}: ${JSON.stringify(detail)}`);
  }
  expect(appt.future).toBeGreaterThan(0);

  // --- Month Overview: jobs completed this month (UTC month, like the server).
  // monthOverview(): serviced leads whose revenueAt (status_updated_at ?? created_at)
  // is in [month start, now), on the is_test = false rows the page reads.
  const month = await one<{ jobs: number; cents: number }>(db, `
    select count(*)::int as jobs, coalesce(sum(quote_cents), 0)::int as cents
      from public.client_leads
     where session_id = $1 and is_test = false and status = 'serviced'
       and coalesce(status_updated_at, created_at) >= date_trunc('month', $2::timestamptz, 'UTC')
       and coalesce(status_updated_at, created_at) < $2::timestamptz`, p);
  expect(month.jobs, `jobs this month at ${pNow}`).toBeGreaterThan(0);

  // --- Summary returned by the function = the rows ------------------------
  const counts = await one<Summary>(db, `
    select (select count(*)::int from public.client_leads where session_id = $1) as leads,
           (select count(*)::int from public.client_leads where session_id = $1 and status = 'serviced') as serviced,
           (select count(*)::int from public.client_events where session_id = $1) as events,
           (select count(*)::int from public.client_reviews where session_id = $1) as reviews,
           (select count(*)::int from public.client_appointments where session_id = $1) as appointments,
           (select count(*)::int from public.lead_messages where session_id = $1) as messages,
           (select count(*)::int from public.client_lead_payments where session_id = $1) as payments`, [DEMO]);
  expect(summary).toEqual(counts);

  // --- Tiles agree with the rows ------------------------------------------
  const react = await one<Measured['reactivation'] & { events_out: number; events_replied: number; wins: number; wins_cents: number; revived_won_cents: number }>(db, `
    select r.contacted, r.replied, r.rebooked, r.recovered_cents::int as recovered_cents,
      (select count(*)::int from public.client_events where session_id = $1 and agent = 'reactivator' and kind = 'outreach') as events_out,
      (select count(*)::int from public.client_events where session_id = $1 and agent = 'reactivator' and kind = 'replied') as events_replied,
      (select count(*)::int from public.client_reactivation_wins where session_id = $1) as wins,
      (select coalesce(sum(won_cents), 0)::int from public.client_reactivation_wins where session_id = $1) as wins_cents,
      (select coalesce(sum(job_value_cents), 0)::int from public.client_leads where session_id = $1 and source = 'revived' and job_outcome = 'won') as revived_won_cents
    from public.client_reactivation r where r.session_id = $1`, [DEMO]);
  expect([react.contacted, react.replied, react.rebooked, react.recovered_cents]).toEqual([240, 31, 9, 314100]);
  expect([react.events_out, react.events_replied, react.wins, react.wins_cents, react.revived_won_cents])
    .toEqual([240, 31, 9, 314100, 314100]);

  const rep = await one<Record<string, number | string | null>>(db, `
    select r.jobs_done, r.rate_asks, r.rated_45, r.on_google, r.refer_asks, r.referrals_in, r.referrals_closed,
           r.referrals_lost, r.referral_revenue_cents::int as referral_revenue_cents, r.avg_rating::text as avg_rating,
      (select count(*)::int from public.client_leads where session_id = $1 and status = 'serviced') as x_jobs,
      (select count(*)::int from public.client_events where session_id = $1 and kind = 'review_request') as x_asks,
      (select count(*)::int from public.client_reviews where session_id = $1 and rating >= 4) as x_45,
      (select count(*)::int from public.client_reviews where session_id = $1) as x_google,
      (select count(*)::int from public.client_events where session_id = $1 and agent = 'reputation' and kind = 'review') as x_review_events,
      (select round(avg(rating)::numeric, 2)::text from public.client_reviews where session_id = $1) as x_avg,
      (select count(*)::int from public.client_leads where session_id = $1 and source = 'referral') as x_ref_in,
      (select count(*)::int from public.client_leads where session_id = $1 and source = 'referral' and job_outcome = 'won') as x_ref_won,
      (select count(*)::int from public.client_leads where session_id = $1 and source = 'referral' and job_outcome = 'lost') as x_ref_lost,
      (select coalesce(sum(job_value_cents), 0)::int from public.client_leads where session_id = $1 and source = 'referral' and job_outcome = 'won') as x_ref_cents
    from public.client_reputation r where r.session_id = $1`, [DEMO]);
  expect(rep.jobs_done).toBe(rep.x_jobs);
  expect(rep.rate_asks).toBe(rep.x_asks);
  expect(rep.rated_45).toBe(rep.x_45);
  expect(rep.on_google).toBe(rep.x_google);
  expect(rep.on_google).toBe(rep.x_review_events);
  expect(rep.avg_rating).toBe(rep.x_avg);
  expect(rep.referrals_in).toBe(rep.x_ref_in);
  expect(rep.referrals_closed).toBe(rep.x_ref_won);
  expect(rep.referrals_lost).toBe(rep.x_ref_lost);
  expect(rep.referral_revenue_cents).toBe(rep.x_ref_cents);

  const ads = (await db.query<{ campaign_id: string; leads: number; spend_cents: number; cpl_cents: number; x_leads: number }>(`
    select a.campaign_id, a.leads, a.spend_cents, a.cpl_cents,
      greatest(1, (select count(*)::int from public.client_leads l
        where l.session_id = $1 and l.source = 'meta' and l.created_at > $2::timestamptz - interval '30 days'
          and ((a.campaign_id = 'demo-termite-inspection') = (l.service = 'Termite')))) as x_leads
    from public.ad_metrics a where a.session_id = $1 order by a.campaign_id`, p)).rows;
  expect(ads.map(a => a.campaign_id)).toEqual(['demo-home-pest-utah-county', 'demo-termite-inspection']);
  for (const a of ads) {
    expect(a.leads).toBe(a.x_leads);
    expect(a.spend_cents).toBe(a.leads * a.cpl_cents);
  }

  // QuickBooks: lead-derived parts match the rows; the rest is the documented
  // recurring-plan constant for the period.
  const qb = await one<Record<string, number | string>>(db, `
    with w as (
      select case when $2::timestamptz - date_trunc('month', $2::timestamptz, 'UTC') >= interval '4 days'
                  then date_trunc('month', $2::timestamptz, 'UTC')
                  else date_trunc('month', date_trunc('month', $2::timestamptz, 'UTC') - interval '1 day', 'UTC') end as s,
             case when $2::timestamptz - date_trunc('month', $2::timestamptz, 'UTC') >= interval '4 days'
                  then $2::timestamptz else date_trunc('month', $2::timestamptz, 'UTC') end as e
    ), o as (select s, e, (extract(epoch from (e - s)) / 86400.0 * 145000)::bigint as other from w)
    select q.period, q.revenue_cents, q.collected_cents, q.ar_cents, q.invoices_outstanding,
      (select coalesce(sum(quote_cents), 0) from public.client_leads
        where session_id = $1 and status = 'serviced' and status_updated_at >= o.s and status_updated_at < o.e)::int + o.other::int as x_revenue,
      (select coalesce(sum(amount_cents), 0) from public.client_lead_payments
        where session_id = $1 and paid_at >= o.s and paid_at < o.e)::int + (o.other * 11 / 12)::int as x_collected,
      (select count(*) from public.client_leads l where session_id = $1 and status = 'serviced'
        and not exists (select 1 from public.client_lead_payments p where p.lead_id = l.id))::int + 6 as x_invoices,
      to_char(o.s at time zone 'UTC', 'YYYY-MM') as x_period
    from public.qb_metrics q, o where q.session_id = $1`, p);
  expect(qb.revenue_cents).toBe(qb.x_revenue);
  expect(qb.collected_cents).toBe(qb.x_collected);
  expect(qb.invoices_outstanding).toBe(qb.x_invoices);
  expect(qb.period).toBe(qb.x_period);

  // --- Jordan Ellis ---------------------------------------------------------
  const j = await one<{ name: string; service: string; quote: number; value: number; status: string; outcome: string; is_test: boolean;
                        appt_local: string; appt_dow: number; appt_days_ago: number; review: number; paid: number; created_ok: boolean }>(db, `
    select l.name, l.service, l.quote_cents::int as quote, l.job_value_cents::int as value, l.status, l.job_outcome as outcome, l.is_test,
      to_char(a.starts_at at time zone 'America/Denver', 'YYYY-MM-DD HH24:MI') as appt_local,
      extract(isodow from a.starts_at at time zone 'America/Denver')::int as appt_dow,
      (($2::timestamptz at time zone 'America/Denver')::date - (a.starts_at at time zone 'America/Denver')::date) as appt_days_ago,
      (select max(rating) from public.client_reviews r where r.session_id = $1 and r.author = 'Jordan Ellis') as review,
      (select coalesce(sum(amount_cents), 0)::int from public.client_lead_payments p where p.lead_id = l.id) as paid,
      l.created_at < a.starts_at as created_ok
    from public.client_leads l
    join public.client_appointments a on a.session_id = l.session_id and a.customer_name = 'Jordan Ellis'
    where l.session_id = $1 and l.phone = '+18015550142'`, p);
  expect(j).toMatchObject({ name: 'Jordan Ellis', service: 'General pest', quote: 34900, value: 34900, status: 'serviced',
                            outcome: 'won', is_test: false, appt_dow: 4, review: 5, paid: 34900, created_ok: true });
  expect(j.appt_local.endsWith(' 09:00')).toBe(true);
  expect(j.appt_days_ago).toBeGreaterThanOrEqual(1);
  expect(j.appt_days_ago).toBeLessThanOrEqual(7);
  const jReviews = await one<{ n: number }>(db,
    `select count(*)::int as n from public.client_reviews where session_id = $1 and author = 'Jordan Ellis'`, [DEMO]);
  expect(jReviews.n).toBe(1);

  // --- is_test and forbidden strings -----------------------------------------
  const hidden = await one<{ n: number }>(db,
    `select count(*)::int as n from public.client_leads where session_id = $1 and is_test is distinct from false`, [DEMO]);
  expect(hidden.n).toBe(0);
  for (const t of CLEARED) {
    const { rows } = await db.query<{ r: string }>(`select row_to_json(x)::text as r from public.${t} x where session_id = $1`, [DEMO]);
    const bad = rows.filter(r => FORBIDDEN.test(r.r));
    expect(bad, `forbidden strings in demo ${t}`).toEqual([]);
  }
  const sess = await one<{ name: string; agent_enabled: boolean; operator_phone: string; google: boolean; mate_name: string }>(db, `
    select collected -> 'company' ->> 'name' as name, agent_enabled, operator_phone,
           (collected ->> 'google_connected')::boolean as google, mate_name
      from public.onboarding_sessions where id = $1`, [DEMO]);
  expect(sess).toEqual({ name: 'Bramblecrest Pest Control', agent_enabled: true, operator_phone: '+18015550100', google: true, mate_name: 'Mate' });

  return {
    pNow, localToday, summary, futureStamps, futureAppointments: appt.future, futureAppointmentsNotBooked: appt.not_booked,
    jobsThisMonth: month.jobs, revenueThisMonthCents: month.cents,
    reactivation: { contacted: react.contacted, replied: react.replied, rebooked: react.rebooked, recovered_cents: react.recovered_cents },
    reputation: { jobs_done: rep.jobs_done, rate_asks: rep.rate_asks, rated_45: rep.rated_45, on_google: rep.on_google,
                  avg_rating: rep.avg_rating, referrals_in: rep.referrals_in, referrals_closed: rep.referrals_closed,
                  referral_revenue_cents: rep.referral_revenue_cents },
    ads: ads.map(a => ({ campaign_id: a.campaign_id, leads: a.leads, spend_cents: a.spend_cents })),
    qb: { period: qb.period, revenue_cents: qb.revenue_cents, collected_cents: qb.collected_cents,
          ar_cents: qb.ar_cents, invoices_outstanding: qb.invoices_outstanding },
    jordan: { quote: j.quote, service: j.service, apptLocal: j.appt_local, apptDow: j.appt_dow, review: j.review, paid: j.paid },
    hiddenDemoLeads: hidden.n,
  };
}

// Clock values, all at or after the real now so the rows' own default
// created_at = now() columns cannot read as future. Picked from next month.
function clockValues(): Array<{ label: string; at: string }> {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth() + 1; // next month (Date.UTC rolls over the year)
  const iso = (d: Date) => d.toISOString();
  const firstAt0010 = new Date(Date.UTC(y, m, 1, 0, 10));
  const mid = new Date(Date.UTC(y, m, 15, 19, 30));
  // Thursday / Friday in the week after the 15th, 17:00 UTC (10:00 Denver).
  const thu = new Date(Date.UTC(y, m, 16, 17, 0));
  while (thu.getUTCDay() !== 4) thu.setUTCDate(thu.getUTCDate() + 1);
  const fri = new Date(thu.getTime() + 86_400_000 + 3 * 3_600_000);
  return [
    { label: '1st of month 00:10 UTC', at: iso(firstAt0010) },
    { label: 'mid-month', at: iso(mid) },
    { label: 'Thursday', at: iso(thu) },
    { label: 'Friday', at: iso(fri) },
  ];
}

/**
 * The exact p_now of the last run that used the default (real) clock: 0027
 * writes it to client_reactivation.updated_at. A second now() read here would
 * be a later transaction and drift from it.
 */
async function lastRunAt(db: PGlite): Promise<string> {
  return (await one<{ t: string }>(db,
    `select to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as t
       from public.client_reactivation where session_id = $1`, [DEMO])).t;
}

/** A shape fingerprint: counts and money totals, no ids or clock-relative stamps. */
async function shape(db: PGlite): Promise<Record<string, unknown>> {
  return one(db, `
    select
      (select count(*)::int from public.client_leads where session_id = $1) as leads,
      (select jsonb_object_agg(status, n) from (select status, count(*)::int n from public.client_leads where session_id = $1 group by status) s) as by_status,
      (select jsonb_object_agg(source, n) from (select source, count(*)::int n from public.client_leads where session_id = $1 group by source) s) as by_source,
      (select coalesce(sum(quote_cents), 0)::bigint from public.client_leads where session_id = $1) as quote_total,
      (select coalesce(sum(amount_cents), 0)::bigint from public.client_lead_payments where session_id = $1) as paid_total,
      (select count(*)::int from public.client_lead_payments where session_id = $1) as payments,
      (select count(*)::int from public.lead_messages where session_id = $1) as messages,
      (select count(*)::int from public.client_events where session_id = $1) as events,
      (select count(*)::int from public.client_reviews where session_id = $1) as reviews,
      (select count(*)::int from public.client_appointments where session_id = $1) as appointments,
      (select row_to_json(r)::jsonb - 'updated_at' from public.client_reactivation r where session_id = $1) as reactivation,
      (select row_to_json(r)::jsonb - 'updated_at' from public.client_reputation r where session_id = $1) as reputation,
      (select jsonb_agg(jsonb_build_object('c', campaign_id, 'l', leads, 's', spend_cents) order by campaign_id) from public.ad_metrics where session_id = $1) as ads,
      (select row_to_json(q)::jsonb - 'id' - 'created_at' - 'synced_at' from public.qb_metrics q where session_id = $1) as qb`, [DEMO]);
}

async function expectRefusal(db: PGlite, pattern: RegExp) {
  const otherBefore = await dumpTenant(db, OTHER);
  const demoBefore = await dumpTenant(db, DEMO);
  const cronBefore = await dumpCron(db);
  await expect(refresh(db)).rejects.toThrow(pattern);
  expect(await dumpTenant(db, OTHER)).toBe(otherBefore);
  expect(await dumpTenant(db, DEMO)).toBe(demoBefore);
  expect(await dumpCron(db)).toBe(cronBefore);
}

/** Fresh DB with 0027 applied (its first fill included). */
async function appliedDb(): Promise<PGlite> {
  const db = await freshDb();
  await applyMigration(db);
  return db;
}

const T = 120_000;

describe('migration 0027 executed in PGlite', () => {
  it('applies cleanly, then rebuilds a valid demo at every clock value (1st 00:10 UTC, mid-month, Thursday, Friday, real now)', async () => {
    const db = await freshDb();
    const otherBefore = await dumpTenant(db, OTHER);
    await applyMigration(db);
    // The migration's own first fill ran at the real now.
    const measured: Measured[] = [await verifyDemo(db, await lastRunAt(db), await refreshlessSummary(db))];
    expect(await dumpTenant(db, OTHER)).toBe(otherBefore);
    for (const c of clockValues()) {
      const s = await refresh(db, c.at);
      measured.push(await verifyDemo(db, c.at, s));
      expect(await dumpTenant(db, OTHER), `other tenant after ${c.label}`).toBe(otherBefore);
    }
    const s = await refresh(db);
    measured.push(await verifyDemo(db, await lastRunAt(db), s));
    expect(await dumpTenant(db, OTHER)).toBe(otherBefore);
    console.log('[0027 measured]', JSON.stringify(measured, null, 1));
  }, T);

  it('never touches the other tenant: its full row dump is identical before and after every run', async () => {
    const db = await freshDb();
    const before = await dumpTenant(db, OTHER);
    expect(before.split('\n').filter(l => l.startsWith('{')).length).toBeGreaterThanOrEqual(17);
    for (const t of CLEARED) expect(before).toMatch(new RegExp(`^${t}:[1-9]`, 'm'));
    await applyMigration(db);
    expect(await dumpTenant(db, OTHER)).toBe(before);
    for (const c of clockValues()) {
      await refresh(db, c.at);
      expect(await dumpTenant(db, OTHER), c.label).toBe(before);
    }
    await refresh(db);
    expect(await dumpTenant(db, OTHER)).toBe(before);
    // The other tenant's cron job is untouched too.
    expect((await one<{ n: number }>(db, `select count(*)::int as n from cron.job where jobname = 'other-tenant-nightly' and command = 'select 2'`)).n).toBe(1);
    console.log('[0027 other tenant]', `${before.length} bytes, ${before.split('\n').filter(l => l.startsWith('{')).length} rows, identical after ${clockValues().length + 2} runs`);
  }, T);

  it('is repeatable: same shape on a second run at the same clock, safe to apply twice, cron swapped', async () => {
    const db = await appliedDb();
    const at = clockValues()[1].at;
    const s1 = await refresh(db, at);
    const shape1 = await shape(db);
    const s2 = await refresh(db, at);
    const shape2 = await shape(db);
    expect(s2).toEqual(s1);
    expect(shape2).toEqual(shape1);

    // Whole migration file a second time.
    const other = await dumpTenant(db, OTHER);
    await applyMigration(db);
    expect(await dumpTenant(db, OTHER)).toBe(other);
    await refresh(db, at);
    expect(await shape(db)).toEqual(shape1);

    const jobs = (await db.query<{ jobname: string; schedule: string; command: string }>(
      `select jobname, schedule, command from cron.job order by jobname`)).rows;
    expect(jobs).toEqual([
      { jobname: 'demo-dash-refresh', schedule: '7 * * * *', command: 'select public.refresh_demo_dash()' },
      { jobname: 'other-tenant-nightly', schedule: '0 3 * * *', command: 'select 2' },
    ]);
    console.log('[0027 repeat]', JSON.stringify({ summary: s1, shape: shape1 }));
  }, T);

  it('refuses a demo-lead child carrying another session_id (lead_messages), writing nothing', async () => {
    const db = await appliedDb();
    await db.query(`insert into public.lead_messages (lead_id, session_id, direction, author, body)
                    values (md5('mate-demo-lead:jordan-ellis')::uuid, $1, 'outbound', 'agent', 'crossed')`, [OTHER]);
    await expectRefusal(db, /lead_messages row\(s\) cross the demo session boundary/);
  }, T);

  it('refuses a demo-lead child carrying another session_id (lead_postcall), writing nothing', async () => {
    const db = await appliedDb();
    await db.query(`insert into public.lead_postcall (lead_id, session_id) values (md5('mate-demo-lead:jordan-ellis')::uuid, $1)`, [OTHER]);
    await expectRefusal(db, /lead_postcall row\(s\) cross the demo session boundary/);
  }, T);

  it('refuses a demo-session child hanging off the other tenant\'s lead (lead_messages), writing nothing', async () => {
    const db = await appliedDb();
    await db.query(`insert into public.lead_messages (lead_id, session_id, direction, author, body)
                    values ('00000000-0000-4000-8000-00000000b002', $1, 'inbound', 'lead', 'crossed')`, [DEMO]);
    await expectRefusal(db, /lead_messages row\(s\) cross the demo session boundary/);
  }, T);

  it('refuses a demo-session child hanging off the other tenant\'s lead (lead_postcall), writing nothing', async () => {
    const db = await appliedDb();
    await db.query(`insert into public.lead_postcall (lead_id, session_id) values ('00000000-0000-4000-8000-00000000b002', $1)`, [DEMO]);
    await expectRefusal(db, /lead_postcall row\(s\) cross the demo session boundary/);
  }, T);

  it('refuses a crossed client_lead_payments row (written past the 0021 trigger), writing nothing', async () => {
    // 0021's insert trigger copies the lead's session_id, so a crossed payment
    // can only exist if a row predates or bypasses it. Simulate that.
    const db = await appliedDb();
    await db.exec(`alter table public.client_lead_payments disable trigger trg_client_lead_payments_before_insert`);
    await db.query(`insert into public.client_lead_payments (lead_id, session_id, amount_cents)
                    values (md5('mate-demo-lead:jordan-ellis')::uuid, $1, 100)`, [OTHER]);
    await db.exec(`alter table public.client_lead_payments enable trigger trg_client_lead_payments_before_insert`);
    await expectRefusal(db, /client_lead_payments row\(s\) cross the demo session boundary/);
  }, T);

  it('refuses when an unknown foreign key points into a cleared table, writing nothing', async () => {
    const db = await appliedDb();
    await db.exec(`create table public.review_replies (
      id uuid primary key default gen_random_uuid(),
      review_id uuid references public.client_reviews(id) on delete cascade)`);
    await expectRefusal(db, /unexpected foreign key\(s\) into the tables it clears: review_replies -> client_reviews/);
  }, T);

  it('refuses when an unknown foreign key points at client_leads from another table, writing nothing', async () => {
    const db = await appliedDb();
    await db.exec(`create table public.lead_notes (
      id uuid primary key default gen_random_uuid(),
      lead_id uuid references public.client_leads(id) on delete cascade)`);
    await expectRefusal(db, /unexpected foreign key\(s\) into the tables it clears: lead_notes -> client_leads/);
  }, T);

  it('refuses on a session that is not flagged is_demo, writing nothing', async () => {
    const db = await appliedDb();
    await db.query(`update public.onboarding_sessions set is_demo = false where id = $1`, [DEMO]);
    await expectRefusal(db, /session b7573135-d4ec-43bb-bf33-a1d365739784 is missing or not is_demo, refusing/);
  }, T);

  it('rolls back when the post-insert is_test recheck finds a hidden demo lead', async () => {
    const db = await appliedDb();
    // Redefine the tester list to include a demo pool phone. The other
    // tenant's phones are outside the pool, so its rows are unchanged by this.
    const { rows } = await db.query<{ phone: string }>(
      `select phone from public.client_leads where session_id = $1 and source <> 'revived' and phone <> '+18015550142' order by phone limit 1`, [DEMO]);
    const poolPhone = rows[0].phone;
    expect(poolPhone).toMatch(/^\+1(801|385)55501\d\d$/);
    await db.exec(`alter table public.client_leads alter column is_test set expression as (${isTestExpr([...TESTER_PHONES, poolPhone])})`);
    expect((await one<{ n: number }>(db,
      `select count(*)::int as n from public.client_leads where session_id = $1 and is_test`, [DEMO])).n).toBe(1);
    await expectRefusal(db, /1 demo lead\(s\) evaluate is_test = true and would be hidden, refusing/);
  }, T);

  it('denies refresh_demo_dash and demo_dash_rand to anon, authenticated and service_role', async () => {
    const db = await appliedDb();
    for (const role of ['anon', 'authenticated', 'service_role']) {
      const priv = await one<{ r: boolean; d: boolean }>(db, `
        select has_function_privilege($1, 'public.refresh_demo_dash(timestamptz)', 'execute') as r,
               has_function_privilege($1, 'public.demo_dash_rand(text)', 'execute') as d`, [role]);
      expect(priv, role).toEqual({ r: false, d: false });
      await db.exec(`set role ${role}`);
      try {
        await expect(db.query('select public.refresh_demo_dash()')).rejects.toThrow(/permission denied for function refresh_demo_dash/);
        await expect(db.query(`select public.refresh_demo_dash(now())`)).rejects.toThrow(/permission denied/);
        await expect(db.query(`select public.demo_dash_rand('x')`)).rejects.toThrow(/permission denied for function demo_dash_rand/);
      } finally {
        await db.exec('reset role');
      }
    }
    // Control: the same default privileges do grant a function created
    // without 0027's revoke, so the denial above is 0027's doing.
    await db.exec(`create function public.probe_default_grant() returns int language sql as 'select 1'`);
    expect((await one<{ a: boolean }>(db, `select has_function_privilege('anon', 'public.probe_default_grant()', 'execute') as a`)).a).toBe(true);
    // The owner still can.
    await expect(refresh(db)).resolves.toBeTruthy();
  }, T);
});

/** Counts in the summary shape, for the migration's own first fill (its return value is not captured by exec). */
async function refreshlessSummary(db: PGlite): Promise<Summary> {
  return one<Summary>(db, `
    select (select count(*)::int from public.client_leads where session_id = $1) as leads,
           (select count(*)::int from public.client_leads where session_id = $1 and status = 'serviced') as serviced,
           (select count(*)::int from public.client_events where session_id = $1) as events,
           (select count(*)::int from public.client_reviews where session_id = $1) as reviews,
           (select count(*)::int from public.client_appointments where session_id = $1) as appointments,
           (select count(*)::int from public.lead_messages where session_id = $1) as messages,
           (select count(*)::int from public.client_lead_payments where session_id = $1) as payments`, [DEMO]);
}

// The public demo's assistant is told facts worked out from these rows, and the rows move with
// the clock. Rebuild them as the hourly job would, look at them as late as the next run, and
// hold every fact in the prompt against the rows and the dashboard's own functions.
describe('the demo assistant\'s facts, on other days and hours', () => {
  const M0020 = mig('0020_lead_live_score.sql');
  const SCORE_SQL = M0020.slice(0, M0020.indexOf('-- 3. Index for reply recency'));
  const usd = (cents: number) => `$${Math.round(cents / 100).toLocaleString('en-US')}`;
  const day = (at: string) => new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Denver' });
  const ms = (l: Lead) => Date.parse(l.created_at);

  /** Names of the facts that do not hold at this moment. */
  async function factsAt(db: PGlite, viewed: string): Promise<string[]> {
    const r = await one<{ leads: Lead[]; messages: Record<string, unknown>[]; scores: { lead_id: string; score: number }[]; sources: SourceRevenueRow[] }>(db, `
      select (select json_agg(l order by l.created_at desc) from public.client_leads l where session_id = $1) as leads,
             (select json_agg(m) from public.lead_messages m where session_id = $1) as messages,
             (select json_agg(v) from public.client_lead_revenue_by_source v where session_id = $1) as sources,
             (select json_agg(json_build_object('session_id', l.session_id, 'lead_id', l.id, 'score', public.mate_lead_score(
                l.quote_cents, null, l.city, l.name, l.phone, l.address, null, l.created_at,
                (select max(m.created_at) from public.lead_messages m where m.lead_id = l.id and m.direction = 'inbound' and m.author = 'lead'),
                $2::timestamptz))) from public.client_leads l where l.session_id = $1) as scores`, [DEMO, viewed]);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(viewed);
      const fake = createFakeDb({ client_lead_scores: r.scores, lead_messages: r.messages });
      const text = buildDemoContext(r.leads, 'Sample Pest', r.sources,
        await loadDemoLeads(fake.client as unknown as Parameters<typeof loadDemoLeads>[0], DEMO, r.leads));

      // What the dashboard shows.
      const score = new Map(r.scores.map(s => [s.lead_id, s.score]));
      const texted = new Set(r.messages.filter(m => m.direction === 'inbound' && m.author === 'lead' && m.channel === 'sms').map(m => m.lead_id));
      const book = r.leads.map(l => ({ ...l, score: score.get(l.id) ?? null }));
      const { recent, older } = partitionByRecency(book);
      const page = applySort(recent, [{ key: 'status', dir: 'asc' }, { key: 'score', dir: 'desc' }]).filter(l => l.status === 'open');
      const open = book.filter(l => l.status === 'open');
      const line = (l: Lead) => `${l.name}, ${l.service}, ${l.city}, ${usd(l.quote_cents!)} quote, came in ${day(l.created_at)}, lead score ${l.score}${texted.has(l.id) ? ', has texted back' : ''}`;
      const oldest = open.reduce((a, l) => (ms(l) < ms(a) ? l : a));
      const sources = summarizeReturn(r.sources).rows;
      const totals = pipelineTotals(r.leads);
      const lost = r.leads.filter(l => l.status === 'quoted' && l.job_outcome === 'lost').length;

      const why = text.match(/^- Why (.+?) is first: (.+?)\. The lead score goes up/m);
      const weakest = text.match(/the weakest source: (.+?) \((\d+)%\)\. Most cash collected: (.+?) \((\$[\d,]+)\)/);
      const label = (s: string) => SOURCE_LABELS[s] ?? s;
      const first = page[0];
      const highest = (of: Lead[]) => Math.max(...of.map(l => l.score!));
      const wrong = Object.entries({
        'the call list is empty': page.length > 0,
        'call order': JSON.stringify([...text.matchAll(/^\d+\. (.+)$/gm)].map(m => m[1])) === JSON.stringify(page.map(line)),
        'older leads': JSON.stringify([...text.matchAll(/^- ([^:\n]+lead score \d+(?:, has texted back)?)$/gm)].map(m => m[1]))
          === JSON.stringify(older.filter(l => l.status === 'open').map(line)),
        'first lead': why?.[1] === first?.name,
        'highest score': !!first && why![2].startsWith(`the highest lead score of the open leads${highest(open) === first.score && !older.some(l => l.status === 'open' && l.score === first.score) ? '' : ' from the last 30 days'} (${first.score})`),
        'shared score': !!first && why![2].includes('share it') === (page.filter(l => l.score === first.score).length > 1),
        'newest': !!first && why![2].includes('the newest open lead') === (ms(first) === Math.max(...open.map(ms))),
        'first has texted back': !!first && why![2].includes('texted back') === texted.has(first.id),
        'oldest': text.includes(`which lead is the oldest: ${line(oldest)}.`),
        'biggest': open.filter(l => l.quote_cents === Math.max(...open.map(o => o.quote_cents!))).some(l => text.includes(`Biggest open quote: ${line(l)}.`)),
        'weakest source': !!weakest && Number(weakest[2]) === Math.min(...sources.map(x => x.winRate!))
          && sources.some(x => label(x.source) === weakest[1] && x.winRate === Number(weakest[2])),
        'top cash': !!weakest && weakest[3] === label(sources[0].source) && weakest[4] === usd(sources[0].collected_cents),
        'each source': sources.every(x => text.includes(`- ${label(x.source)}: ${x.won} of ${x.leads} leads won (${x.winRate}%), ${usd(x.collected_cents)} collected`)),
        'mostly undecided': text.includes('mostly undecided') === sources.every(x => x.lost * 2 <= x.leads - x.won),
        'revenue': text.includes(`Revenue won so far: ${usd(totals.cents.serviced)}, from ${totals.counts.serviced} finished jobs.`),
        'counts': text.includes(`${r.leads.length} leads in all: ${totals.counts.open} open, ${totals.counts.booked} booked, ${totals.counts.quoted} quoted (${lost} of them said no`),
        'stages': text.includes(`open ${usd(totals.cents.open)}, booked ${usd(totals.cents.booked)}, quoted ${usd(totals.cents.quoted)}.`),
        'response time': text.includes(`Average response time to a new lead: ${speedStats(r.leads).avgReplySeconds} seconds.`),
        'today': text.includes(`Today is ${day(viewed)}.`),
        'no lead from the future': r.leads.every(l => ms(l) <= Date.parse(viewed)),
        'no blanks': !/undefined|null|NaN/.test(text),
      }).filter(([, ok]) => !ok).map(([what]) => what);
      return wrong;
    } finally { vi.useRealTimers(); }
  }

  it('hold for 62 days, at every hour of the day', async () => {
    const db = await appliedDb();
    await db.exec(SCORE_SQL);
    const wrong: string[] = [];
    // Two runs a day, moving through the hours, and the first run of each UTC month: the newest
    // lead is then minutes old, has not texted back and is not first.
    const runs = Array.from({ length: 62 * 2 }, (_, i) => Date.UTC(2027, 0, 1 + Math.floor(i / 2), (i * 11) % 24, 7));
    for (const ran of [...runs, Date.UTC(2027, 1, 1, 0, 7), Date.UTC(2027, 2, 1, 0, 7)]) {
      await refresh(db, new Date(ran).toISOString());
      await db.exec('vacuum'); // nothing else clears the deleted rows here, and reads slow to a crawl
      for (const late of [0, 59]) { // minutes: just after the run, and just before the next
        const viewed = new Date(ran + late * 60_000).toISOString();
        const bad = await factsAt(db, viewed);
        if (bad.length) wrong.push(`${viewed}: ${bad.join(', ')}`);
      }
    }
    expect(wrong).toEqual([]);
  }, T);
});
