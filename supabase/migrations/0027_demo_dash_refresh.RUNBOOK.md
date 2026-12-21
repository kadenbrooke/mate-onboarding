# 0027 demo dash refresh: production runbook

Every step that writes to the live project (`jeqnvdlfybpmbovywknz`) needs the founder's go for that step. Steps 1 and 2 are read-only.

All live SQL goes through the Management API `database/query` endpoint (it runs as `postgres`), from the amos repo, with the token from the secret helper and never pasted:

```sh
cd ~/kaden/amos
q() {  # q <sql file>  -> JSON rows on stdout
  node scripts/secrets/secret.mjs run -e SUPABASE_PAT -- bash -c 'set -o pipefail; jq -Rs "{query: .}" "$0" | curl -sS --fail-with-body -X POST "https://api.supabase.com/v1/projects/jeqnvdlfybpmbovywknz/database/query" -H "Authorization: Bearer $SUPABASE_PAT" -H "Content-Type: application/json" --data @-' "$1"
}
M=~/kaden/mate-onboarding   # a checkout of the merged branch
```

## 1. Read-only pre-checks

Save the following as a file and run it with `q`. Compare the results with what 0027 expects.

```sql
-- (a) Foreign keys into the tables 0027 clears. Expect exactly three:
--     lead_messages, lead_postcall and client_lead_payments -> client_leads.
select conrelid::regclass as child, confrelid::regclass as parent, conname, confdeltype
  from pg_constraint
 where contype = 'f'
   and confrelid::regclass::text in ('client_leads','lead_messages','lead_postcall','client_lead_payments',
     'client_events','client_appointments','client_reactivation','client_reactivation_wins',
     'client_reputation','client_reviews','client_incidents','ad_metrics','qb_metrics');
-- (b) is_test definition. Expect the two tester phones from amos 032, no 555 number.
select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d
  join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
 where d.adrelid = 'public.client_leads'::regclass and a.attname = 'is_test';
-- (c) Demo cron jobs. Expect demo-dash-date-roll only.
select jobname, schedule, active from cron.job where jobname like 'demo-dash%';
```

0027 refuses to run if (a) shows any other foreign key, or if a lead child crosses the demo session boundary. In either case it writes nothing.

## 2. Read-only snapshot (before apply)

This saves the demo session fields, the old `demo-dash-date-roll` job (its SQL is in no repo), and every row 0027 deletes. Keep the file outside any repo: it contains the old ad row, which is a real client's campaign.

```sh
mkdir -p ~/am5-dash-snapshots && chmod 700 ~/am5-dash-snapshots
S=~/am5-dash-snapshots/demo-before-0027-$(date -u +%Y%m%dT%H%MZ).json
q "$M/supabase/ops/0027-demo-snapshot.sql" | jq '.[0].snapshot' > "$S" && chmod 600 "$S"
jq '{taken_at, cron: (.cron.command != null), rows: (.rows | map_values(length))}' "$S"
```

Do not apply until `cron` is `true` (the old job's SQL is captured) and the row counts look like the live demo: about 40 leads, 25 events, 1 ad row.

## 3. Apply 0027 (founder go)

```sh
q "$M/supabase/migrations/0027_demo_dash_refresh.sql"
```

One request does all of this: it creates both functions, revokes execute from every API role, unschedules `demo-dash-date-roll`, schedules `demo-dash-refresh` (`7 * * * *`), and runs the first fill.

## 4. Verify (read-only)

```sql
select jobname, schedule from cron.job where jobname like 'demo-dash%';           -- demo-dash-refresh only
select has_function_privilege('anon', 'public.refresh_demo_dash(timestamptz)', 'execute'),
       has_function_privilege('service_role', 'public.refresh_demo_dash(timestamptz)', 'execute'); -- false, false
select count(*) filter (where is_test) as hidden, count(*) as leads
  from public.client_leads where session_id = 'b7573135-d4ec-43bb-bf33-a1d365739784';   -- hidden = 0
```

Then load `/dash/demo` at 390x844 and 1440x900.

## 5. Deploy the app

Deploy from clean `main` after the merge. The 5/5 crew, the hidden Needs Attention tile and the crew text need it. There are no edge function changes.

## Rollback and restore

**Stop only (founder go):** `q "$M/supabase/migrations/rollback-0027_demo_dash_refresh.sql"`. This unschedules `demo-dash-refresh` and drops both functions. It restores no rows and does not re-create the old job.

**Restore (manual, by hand).** There is no executable restore script in the repo on purpose. If the old data or the old job is ever wanted back:

- **Who:** the founder, or an agent the founder names for that one restore. Each write needs the founder's go.
- **From:** the step 2 snapshot file in `~/am5-dash-snapshots/` and nothing else.
- **When:** only after the stop-only rollback has run, so the hourly rebuild can't overwrite the restore.
- **How:**
  1. Read the snapshot first. Every row must carry `session_id` = `b7573135-d4ec-43bb-bf33-a1d365739784`, and every `lead_messages`, `lead_postcall` and `client_lead_payments` row must point at a lead in the snapshot's own `client_leads`. Read `.cron.command` in full: once scheduled, it runs daily as postgres.
  2. Write the restore SQL by hand for that snapshot. In one transaction:
     - delete the demo session's current rows, children before leads;
     - re-insert the snapshot rows, leads before children (leave out the generated `client_leads.is_test` column);
     - put back `agent_enabled`, `operator_phone` and `collected` on the session;
     - optionally `cron.schedule` the old job from `.cron`.
  3. Have the SQL reviewed, then run it with `q` on the founder's go.
- **Never restore `ad_metrics`:** the old row is a real client's campaign and must not go back on a public page.
- Restoring the old job also brings back the old bug: the daily date roll pushes jobs into the future.
