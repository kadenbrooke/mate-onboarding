// @vitest-environment node
//
// Runs migrations 0003, 0028 and 0028's rollback, as written, in a real Postgres
// (PGlite, in-process) and calls demo_counter_bump as each API role.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const sql = (file: string) => readFileSync(path.join(process.cwd(), 'supabase/migrations', file), 'utf8');
let db: PGlite;

async function bumpAs(role: string) {
  await db.exec(`set role ${role}`);
  try {
    return (await db.query<{ ok: boolean }>(`select public.demo_counter_bump('sms_reply_global', '-', 100) as ok`)).rows[0].ok;
  } finally { await db.exec('reset role'); }
}

beforeAll(async () => {
  db = new PGlite();
  // Supabase's stock roles and default privileges.
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  `);
  await db.exec(sql('0003_demo_sms_conversations.sql'));
}, 60_000);
afterAll(() => db.close());

describe('migration 0028: who may call demo_counter_bump', () => {
  it('is open to the public roles before it (the hole it closes)', async () => {
    expect(await bumpAs('anon')).toBe(true);
    expect(await bumpAs('authenticated')).toBe(true);
  });

  it('denies anon and authenticated, and still works for service_role', async () => {
    await db.exec(sql('0028_demo_counter_bump_grants.sql'));
    await expect(bumpAs('anon')).rejects.toThrow(/permission denied for function demo_counter_bump/);
    await expect(bumpAs('authenticated')).rejects.toThrow(/permission denied for function demo_counter_bump/);
    expect(await bumpAs('service_role')).toBe(true);
    // PUBLIC itself lost it too: a role with no grant of its own is refused.
    await db.exec('create role nobody; grant usage on schema public to nobody');
    await expect(bumpAs('nobody')).rejects.toThrow(/permission denied/);
    // Two bumps from the first test, one from service_role, none from the refused.
    expect((await db.query<{ n: number }>('select n from public.demo_counters')).rows).toEqual([{ n: 3 }]);
  });

  it('rollback keeps service_role working and hands nothing back to the public roles', async () => {
    await db.exec(sql('rollback-0028_demo_counter_bump_grants.sql'));
    for (const role of ['anon', 'authenticated', 'nobody']) await expect(bumpAs(role), role).rejects.toThrow(/permission denied/);
    expect(await bumpAs('service_role')).toBe(true);
  });
});
