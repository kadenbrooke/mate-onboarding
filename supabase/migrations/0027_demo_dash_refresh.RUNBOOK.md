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

- **Stop only:** run `q "$M/supabase/migrations/rollback-0027_demo_dash_refresh.sql"`. This stops the hourly rebuild and drops the functions. It restores no rows.
- **Full restore from the step 2 snapshot (a production write, founder go):**

```sh
jq -r '.cron.command' "$S"   # read it: once restored it runs daily as postgres
q "$M/supabase/migrations/rollback-0027_demo_dash_refresh.sql"   # must run first; restore refuses otherwise
R=$(mktemp -d)/restore.sql
node -e 'const fs=require("fs");const s=fs.readFileSync(process.argv[1],"utf8").trim();if(s.includes("$snap$"))throw new Error("marker in snapshot");fs.writeFileSync(process.argv[3],fs.readFileSync(process.argv[2],"utf8").replace("__SNAPSHOT_JSON__",()=>s))' "$S" "$M/supabase/ops/0027-demo-restore.sql" "$R"
q "$R"
```

  Before any write, the restore checks the whole snapshot. It accepts only the expected keys and the 13 tables; every row key must be a live column, every row must be in the demo session, and every lead child must point at a lead in the snapshot. Any mismatch stops it with nothing written. It then puts back every row 0027 deleted, the session fields, and the old daily job, all in one transaction. It deliberately does not restore `ad_metrics`, because the old row is a real client's campaign. If you restore the old job, the old bug comes back too: the daily date roll pushes jobs into the future.

Neither the snapshot nor the restore SQL has been run anywhere yet. Running the restore against a copy first is part of the local verification still waiting on the founder.
