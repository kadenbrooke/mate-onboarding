// @vitest-environment node
//
// Every lead the demo refresh (migration 0027) writes must reach the
// dashboard. The dashboard reads client_leads with is_test = false
// (app/dash/[sessionId]/page.tsx), and on the live project is_test is a
// GENERATED column (amos migration 032):
//
//   coalesce(phone, '') in (<founder tester phone>, <reseller tester phone>)
//
// so a demo lead is hidden only if its phone equals one of those two real
// lines. This test does NOT run 0027. It checks, from the migration's text:
//   1. every phone 0027 can give a lead is in the fictional 555-0100..0199
//      range (801 and 385), which no real line, and so no tester phone, can
//      ever hold;
//   2. in a real Postgres (PGlite), a client_leads table carrying the 032
//      column shape counts every one of those phones through the page's exact
//      filter, while a tester phone stays excluded;
//   3. the page still filters on is_test = false and 0027 still refuses to
//      publish a demo whose leads evaluate is_test = true.
// The founder's tester number is not copied into this repo; the reseller's
// (already in 0011) stands in for the allowlist, and check 1 covers both.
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

// The pool generator, copied from 0027 and pinned to its text below.
const POOL_801 = `select 1 as grp, x, '+1801555' || lpad(x::text, 4, '0') as p from generate_series(101, 199) x where x <> 142`;
const POOL_385 = `select 2, x, '+1385555' || lpad(x::text, 4, '0') from generate_series(101, 189) x`;

function demoLeadPhones(): string[] {
  const pool: string[] = [];
  for (let x = 101; x <= 199; x++) if (x !== 142) pool.push(`+1801555${String(x).padStart(4, '0')}`);
  for (let x = 101; x <= 189; x++) pool.push(`+1385555${String(x).padStart(4, '0')}`);
  // Literal lead phones in the migration (Jordan); the operator line is not a lead.
  const literals = [...MIGRATION.matchAll(/'(\+1\d{10})'/g)].map(m => m[1]).filter(p => p !== '+18015550100');
  return [...new Set([...pool, ...literals])];
}

describe('demo leads stay visible on the dashboard (is_test)', () => {
  it('assigns lead phones only from the pool and literals this test models', () => {
    expect(MIGRATION).toContain(POOL_801);
    expect(MIGRATION).toContain(POOL_385);
    expect(MIGRATION).toContain(`'+18015550142'`);
  });

  it('gives every demo lead a fictional 555-01xx number, never a real line', () => {
    const phones = demoLeadPhones();
    expect(phones).toContain('+18015550142');
    expect(phones.length).toBeGreaterThanOrEqual(169 + 1); // 160 generated + 9 revived + Jordan
    for (const p of phones) expect(p).toMatch(/^\+1(801|385)55501\d\d$/);
  });

  it('counts every demo phone through the page filter, while a tester phone stays out', async () => {
    const db = new PGlite();
    try {
      await db.exec(`
        create table client_leads (
          id uuid primary key default gen_random_uuid(),
          session_id uuid not null,
          phone text,
          is_test boolean generated always as (coalesce(phone, '') in ('+13852939577')) stored,
          unique (session_id, phone)
        );
      `);
      const phones = demoLeadPhones();
      await db.query(
        `insert into client_leads (session_id, phone) select $1::uuid, unnest($2::text[])`,
        [DEMO_SESSION_ID, phones],
      );
      await db.query(`insert into client_leads (session_id, phone) values ($1::uuid, '+13852939577')`, [DEMO_SESSION_ID]);

      // The page's query: session_id = demo and is_test = false.
      const { rows } = await db.query<{ n: number }>(
        `select count(*)::int as n from client_leads where session_id = $1::uuid and is_test = false`,
        [DEMO_SESSION_ID],
      );
      expect(rows[0].n).toBe(phones.length);
      const jordan = await db.query<{ is_test: boolean }>(
        `select is_test from client_leads where phone = '+18015550142'`,
      );
      expect(jordan.rows[0].is_test).toBe(false);
    } finally {
      await db.close();
    }
  });

  it('keeps the page filter and the migration guard that this proof leans on', () => {
    expect(PAGE).toContain(".eq('is_test', false)");
    expect(MIGRATION).toMatch(/where session_id = c_demo and is_test;\s+if v_bad > 0 then\s+raise exception/);
  });
});
