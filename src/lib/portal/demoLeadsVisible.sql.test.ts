// @vitest-environment node
//
// SCOPE: this test checks the is_test FILTER SEMANTICS that the demo relies
// on. It is NOT an end-to-end test of migration 0027: it never runs 0027 or
// any function it defines, and it does not prove the rebuilt dataset. It reads
// 0027's text only to take its phone list and its pre-write check statement.
//
// Background: the dashboard reads client_leads with is_test = false
// (app/dash/[sessionId]/page.tsx). On the live project is_test is GENERATED
// (amos migration 032) as
//
//   coalesce(phone, '') in (<founder tester phone>, <reseller tester phone>)
//
// so a lead is hidden when its phone is on that two-phone list. The founder's
// personal number is kept out of this repo: TESTER_PHONES holds the reseller
// number (already in 0011) and an invalid-exchange stand-in (801-000-0001,
// never a real line) in the founder's slot, so the list has the same shape.
//
// Checks:
//   1. every phone 0027 can give a lead is in the fictional 555-0100..0199
//      range (801 and 385), so it can never equal a real tester line;
//   2. in a real Postgres (PGlite) with a 032-shaped generated column, every
//      demo phone passes the page's is_test = false filter and BOTH tester
//      phones are excluded;
//   3. 0027's pre-write check statement, run over that column's own
//      generation expression, finds 0 demo phones and flags both testers;
//   4. NULL is treated as hidden: with an expression that is not NULL-safe,
//      the page filter drops a NULL is_test row and the guard counts it;
//   5. the page filter and 0027's NULL-safe guards are still in place.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { DEMO_SESSION_ID } from './demo';

const MIGRATION = readFileSync(
  path.join(process.cwd(), 'supabase/migrations/0027_demo_dash_refresh.sql'), 'utf8',
);
const PAGE = readFileSync(
  path.join(process.cwd(), 'src/app/dash/[sessionId]/page.tsx'), 'utf8',
);

// Two tester phones, like amos 032. The second is a stand-in (see header).
const TESTER_PHONES = ['+13852939577', '+18010000001'] as const;
const IS_TEST_032_SHAPE =
  `coalesce(phone, '') in (${TESTER_PHONES.map(p => `'${p}'`).join(', ')})`;

// The pool generator, copied from 0027 and pinned to its text below.
const POOL_801 = `select 1 as grp, x, '+1801555' || lpad(x::text, 4, '0') as p from generate_series(101, 199) x where x <> 142`;
const POOL_385 = `select 2, x, '+1385555' || lpad(x::text, 4, '0') from generate_series(101, 189) x`;
// 0027's pre-write check, pinned to its text below.
const PRECHECK = `select count(*) from unnest($1::text[]) as u(phone) where (%s) is distinct from false`;

function demoLeadPhones(): string[] {
  const pool: string[] = [];
  for (let x = 101; x <= 199; x++) if (x !== 142) pool.push(`+1801555${String(x).padStart(4, '0')}`);
  for (let x = 101; x <= 189; x++) pool.push(`+1385555${String(x).padStart(4, '0')}`);
  // Literal lead phones in the migration (Jordan); the operator line is not a lead.
  const literals = [...MIGRATION.matchAll(/'(\+1\d{10})'/g)].map(m => m[1]).filter(p => p !== '+18015550100');
  return [...new Set([...pool, ...literals])];
}

async function withLeadsTable<T>(isTestExpr: string, fn: (db: PGlite) => Promise<T>): Promise<T> {
  const db = new PGlite();
  try {
    await db.exec(`
      create table client_leads (
        id uuid primary key default gen_random_uuid(),
        session_id uuid not null,
        phone text,
        is_test boolean generated always as (${isTestExpr}) stored
      );
    `);
    return await fn(db);
  } finally {
    await db.close();
  }
}

async function generationExpr(db: PGlite): Promise<string> {
  const { rows } = await db.query<{ expr: string }>(`
    select pg_get_expr(d.adbin, d.adrelid) as expr
      from pg_attribute a join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
     where a.attrelid = 'client_leads'::regclass and a.attname = 'is_test'`);
  return rows[0].expr;
}

describe('demo leads and the is_test filter (semantics, not 0027 end to end)', () => {
  it('pins the phone pool and the pre-check this test models to 0027', () => {
    expect(MIGRATION).toContain(POOL_801);
    expect(MIGRATION).toContain(POOL_385);
    expect(MIGRATION).toContain(`c_jordan_phone constant text := '+18015550142'`);
    expect(MIGRATION).toContain(`'${PRECHECK}'`);
    expect(MIGRATION).toContain('using v_pool || c_jordan_phone');
  });

  it('gives every demo lead a fictional 555-01xx number, never a real line', () => {
    const phones = demoLeadPhones();
    expect(phones).toContain('+18015550142');
    expect(phones.length).toBeGreaterThanOrEqual(160 + 9 + 1); // generated + revived + Jordan
    for (const p of phones) expect(p).toMatch(/^\+1(801|385)55501\d\d$/);
    for (const t of TESTER_PHONES) expect(phones).not.toContain(t);
  });

  it('counts every demo phone through the page filter and excludes both tester phones', async () => {
    await withLeadsTable(IS_TEST_032_SHAPE, async (db) => {
      const phones = demoLeadPhones();
      await db.query(
        `insert into client_leads (session_id, phone) select $1::uuid, unnest($2::text[])`,
        [DEMO_SESSION_ID, [...phones, ...TESTER_PHONES]],
      );
      // The page's query: session_id = demo and is_test = false.
      const visible = await db.query<{ phone: string }>(
        `select phone from client_leads where session_id = $1::uuid and is_test = false`,
        [DEMO_SESSION_ID],
      );
      const shown = visible.rows.map(r => r.phone);
      expect(shown).toHaveLength(phones.length);
      expect(shown).toContain('+18015550142');
      for (const t of TESTER_PHONES) expect(shown).not.toContain(t);
    });
  });

  it("runs 0027's pre-write check over the column's own expression: 0 demo phones, both testers flagged", async () => {
    await withLeadsTable(IS_TEST_032_SHAPE, async (db) => {
      const sql = PRECHECK.replace('%s', await generationExpr(db));
      const demo = await db.query<{ count: number }>(sql, [demoLeadPhones()]);
      expect(Number(demo.rows[0].count)).toBe(0);
      const testers = await db.query<{ count: number }>(sql, [[...TESTER_PHONES]]);
      expect(Number(testers.rows[0].count)).toBe(2);
    });
  });

  it('treats a NULL is_test as hidden: the filter drops it and the guard counts it', async () => {
    // An expression without coalesce yields NULL for a NULL phone.
    await withLeadsTable(`phone in (${TESTER_PHONES.map(p => `'${p}'`).join(', ')})`, async (db) => {
      await db.query(`insert into client_leads (session_id, phone) values ($1::uuid, null)`, [DEMO_SESSION_ID]);
      const visible = await db.query<{ n: number }>(
        `select count(*)::int as n from client_leads where session_id = $1::uuid and is_test = false`,
        [DEMO_SESSION_ID],
      );
      expect(visible.rows[0].n).toBe(0);
      const guarded = await db.query<{ n: number }>(
        `select count(*)::int as n from client_leads where session_id = $1::uuid and is_test is distinct from false`,
        [DEMO_SESSION_ID],
      );
      expect(guarded.rows[0].n).toBe(1);
      const pre = await db.query<{ count: number }>(PRECHECK.replace('%s', await generationExpr(db)), [[null]]);
      expect(Number(pre.rows[0].count)).toBe(1);
    });
  });

  it('keeps the page filter and both NULL-safe guards in 0027', () => {
    expect(PAGE).toContain(".eq('is_test', false)");
    expect(MIGRATION).toMatch(/where session_id = c_demo and is_test is distinct from false;\s+if v_bad > 0 then\s+raise exception/);
    expect(MIGRATION).not.toMatch(/and is_test;/);
  });
});
