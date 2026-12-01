import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { postgresSkipReason, startPostgres, type PostgresSession } from "./helpers/postgres";

const migrations = join(process.cwd(), "supabase/migrations");
const forward = "20261201022000_0279_plan_invite_private_salt.sql";
const rollback = "20261201022000_0279_plan_invite_private_salt_rollback.sql";
const plan = "01000000-0000-4000-8000-000000000001";
const host = "01000000-0000-4000-8000-000000000002";
const oldInvite = "01000000-0000-4000-8000-000000000003";
const newInvite = "01000000-0000-4000-8000-000000000004";
const oldDigest = "fixture-legacy-digest";
const newDigest = "fixture-new-digest";
const at = "2026-01-01T12:00:00Z";
const expiry = "2026-01-01T18:00:00Z";
const mint = (id: string, digest: string) => `select public.create_plan_invite_atomic(
  '${plan}','${id}','${host}','${digest}','fixture-${id}','${at}','${expiry}') ->> 'code'`;
const consume = (digest: string) => `select public.consume_plan_invite_atomic(
  '${plan}','${digest}','${at}') ->> 'code'`;

describe.skipIf(postgresSkipReason() !== null)("private Plan invite hashes", () => {
  let database: PostgresSession;
  beforeAll(async () => {
    database = await startPostgres({ label: "plan-invite-salt-0279" });
    database.applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
    for (const name of readdirSync(migrations).filter((name) => name.endsWith(".sql") && name < forward).sort()) {
      database.applyFile(join(migrations, name));
    }
  });

  afterAll(async () => database?.stop());

  it("protects both stored digests, accepts issued links and restores stored digests on rollback", async () => {
    database.sql(`insert into public.plans (id, title, start_time) values ('${plan}', 'Fixture Plan', '${expiry}');
      insert into public.plan_crew_members(id, plan_id, name, token_hash) values ('${host}', '${plan}', 'Fixture host', repeat('a',64));`);
    expect(database.sql(mint(oldInvite, oldDigest))).toBe("created");
    const stored = (id: string) => database.sql(`select token_hash from public.plan_invites where id = '${id}'`);
    expect(stored(oldInvite)).toBe(oldDigest);
    database.applyFile(join(migrations, forward));
    const hashed = stored(oldInvite);
    expect(hashed).toMatch(/^[0-9a-f]{64}$/);
    expect(database.sql(consume(hashed))).toBe("not_found");
    expect(database.sql(`set role service_role; ${consume(oldDigest)}`)).toBe("consumed");
    expect(database.sql(`set role service_role; ${mint(newInvite, newDigest)}`)).toBe("created");
    expect(stored(newInvite)).toMatch(/^[0-9a-f]{64}$/);
    expect(database.sql(`set role service_role; select public.plan_invite_id_for_digest('${plan}','${newDigest}')`)).toBe(newInvite);
    expect((await database.attempt("set role service_role; select salt from pubmax_private.plan_invite_salt")).ok).toBe(false);
    expect((await database.attempt(`set role authenticated; ${consume(newDigest)}`)).ok).toBe(false);
    database.applyFile(join(migrations, "rollback", rollback));
    expect(stored(oldInvite)).toBe(oldDigest);
    expect(stored(newInvite)).toBe(newDigest);
    expect(database.sql(consume(newDigest))).toBe("consumed");
  });
});
