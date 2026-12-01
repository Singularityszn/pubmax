import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { postgresSkipReason, startPostgres, type PostgresSession } from "./helpers/postgres";

const skipReason = postgresSkipReason();
const migrations = join(process.cwd(), "supabase/migrations");
const migration = "20261201075300_0281_plan_invite_decline.sql";
const planId = "10000000-0000-4000-8000-000000000001";
const hostId = "20000000-0000-4000-8000-000000000002";
const guestId = "30000000-0000-4000-8000-000000000003";
let session: PostgresSession | undefined;

function db(): PostgresSession {
  if (!session) throw new Error("PostgreSQL session unavailable");
  return session;
}

function reply(status: "going" | "declined", existingMemberId?: string) {
  return JSON.parse(db().sql(`select public.upsert_plan_invite_rsvp_membership_atomic(
    '${planId}', repeat('a', 64), 'Example Guest', '${status}', '${guestId}',
    ${existingMemberId ? `'${existingMemberId}'` : "null"}, 'Example Guest', repeat('b', 64),
    repeat('c', 64), repeat('d', 64), now(), 200)`)) as unknown;
}

describe.skipIf(skipReason !== null)("0281 private invite declines", () => {
  beforeAll(async () => {
    session = await startPostgres({ label: "plan-invite-decline", database: "pubmax_plan_invite_decline" });
    db().applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
    for (const name of readdirSync(migrations).filter((name) => name.endsWith(".sql") && name < migration).sort()) {
      db().applyFile(join(migrations, name));
    }
    db().sql(`
      insert into public.plans (id, title, start_time) values ('${planId}', 'Example night', now());
      insert into public.plan_crew_members (id, plan_id, name, token_hash, joined_at, updated_at)
        values ('${hostId}', '${planId}', 'Example Host', repeat('e', 64), now() - interval '1 hour', now());
    `);
  }, 600_000);

  afterAll(async () => { await session?.stop(); });

  it("releases the guest seat, preserves the host seat and discards declines on rollback", () => {
    expect(reply("going")).toMatchObject({ outcome: "saved", member_id: guestId });
    expect(reply("declined", guestId)).toMatchObject({ outcome: "invalid" });

    db().applyFile(join(migrations, migration));
    const signature = "public.upsert_plan_invite_rsvp_membership_atomic(uuid,text,text,text,uuid,uuid,text,text,text,text,timestamptz,integer)";
    for (const role of ["anon", "authenticated"]) {
      expect(db().sql(`select has_function_privilege('${role}', '${signature}', 'EXECUTE')`)).toBe("f");
      expect(db().sql(`select has_table_privilege('${role}', 'public.plan_invite_rsvps', 'SELECT')`)).toBe("f");
    }
    expect(reply("declined", hostId)).toMatchObject({ outcome: "forbidden" });
    expect(reply("declined", guestId)).toMatchObject({ outcome: "saved", member_id: null, is_update: true });
    expect(reply("declined")).toMatchObject({ outcome: "saved", member_id: null, is_update: true });
    expect(db().sql(`select status from public.plan_invite_rsvps where plan_id = '${planId}' and member_id is null`)).toBe("declined");
    expect(db().sql(`select id from public.plan_crew_members where plan_id = '${planId}' and membership_revoked_at is null`)).toBe(hostId);
    expect(reply("going")).toMatchObject({ outcome: "saved", member_id: guestId, is_update: true });
    expect(reply("declined", guestId)).toMatchObject({ outcome: "saved", member_id: null });

    db().applyFile(join(migrations, "rollback", migration.replace(".sql", "_rollback.sql")));
    expect(db().sql(`select count(*) from public.plan_invite_rsvps where plan_id = '${planId}'`)).toBe("0");
    expect(reply("declined")).toMatchObject({ outcome: "invalid" });
    expect(db().sql(`select id from public.plan_crew_members where plan_id = '${planId}' and membership_revoked_at is null`)).toBe(hostId);
  });
});
