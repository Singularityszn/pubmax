import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

const skip = postgresSkipReason();
const name = "20261204190000_0300_pub_pal_attestation_optional";
const forward = join(process.cwd(), `supabase/migrations/${name}.sql`);
const rollback = join(process.cwd(), `supabase/migrations/rollback/${name}_rollback.sql`);
const legacyOwner = "e0000000-0000-4000-8000-000000000001";
const newOwner = "e0000000-0000-4000-8000-000000000002";
const legacyStamp = "2026-08-08 00:00:00+00";
let session: PostgresSession;

// The same columns lib/pubPalStore.ts inserts for a new Pal: no attestation.
const newPalInsert = (owner: string) => asServiceRole(`insert into public.pub_pals
  (id, owner_id, name, appearance, personality, voice, muted, hidden, proposal_preferences)
  values (gen_random_uuid(), '${owner}', 'Moss', '{}'::jsonb, '{}'::jsonb, '{}'::jsonb, false, false, '{}'::jsonb)`);

beforeAll(async () => {
  if (skip) return;
  session = await startMigratedPostgres({ label: "pub-pal-attestation", database: "pub_pal_attestation" });
});
afterAll(async () => { await session?.stop(); });

describe.skipIf(skip !== null)("Pal attestation is optional", () => {
  it("stores a new Pal with no attestation, keeps legacy ones, and guards the rollback", async () => {
    session.sql(`insert into auth.users(id) values ('${legacyOwner}'), ('${newOwner}')`);
    session.applyFile(rollback);
    expect((await session.attempt(newPalInsert(newOwner))).ok).toBe(false);
    session.sql(asServiceRole(`insert into public.pub_pals
      (id, owner_id, name, adult_attested_at, appearance, personality, voice)
      values (gen_random_uuid(), '${legacyOwner}', 'Ripley', '${legacyStamp}', '{}'::jsonb, '{}'::jsonb, '{}'::jsonb)`));

    session.applyFile(forward);
    session.sql(newPalInsert(newOwner));
    expect(session.sql(`select adult_attested_at is null from public.pub_pals where owner_id = '${newOwner}'`)).toBe("t");
    expect(session.sql(`select adult_attested_at = '${legacyStamp}' from public.pub_pals where owner_id = '${legacyOwner}'`)).toBe("t");

    expect(() => session.applyFile(rollback)).toThrow();
    expect(session.sql(`select adult_attested_at is null from public.pub_pals where owner_id = '${newOwner}'`)).toBe("t");
    session.sql(`delete from public.pub_pals where owner_id = '${newOwner}'`);
    session.applyFile(rollback);
    expect((await session.attempt(newPalInsert(newOwner))).ok).toBe(false);
    session.applyFile(forward);
  });
});
