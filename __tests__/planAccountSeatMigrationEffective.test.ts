import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { postgresSkipReason, startPostgres, type PostgresSession } from "./helpers/postgres";

const migrations = join(process.cwd(), "supabase/migrations");
const skip = postgresSkipReason();
const plan = "10000000-0000-4000-8000-000000000001";
const host = "20000000-0000-4000-8000-000000000002";
const user = "30000000-0000-4000-8000-000000000003";
const guest = "40000000-0000-4000-8000-000000000004";
const joined = "50000000-0000-4000-8000-000000000005";
let session: PostgresSession;

describe.skipIf(skip !== null)("account RSVP and Join share a seat", () => {
  beforeAll(async () => {
    session = await startPostgres({ label: "account-seat", database: "pubmax_account_seat" });
    session.applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
    for (const name of readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort()) {
      session.applyFile(join(migrations, name));
    }
    session.sql(`insert into auth.users(id) values ('${user}');
      insert into public.plans(id,title,start_time) values ('${plan}','Test',now()+interval '1 day');
      insert into public.plan_crew_members(id,plan_id,name,token_hash,joined_at,updated_at)
      values ('${host}','${plan}','Host',repeat('a',64),now()-interval '1 hour',now());`);
  }, 600_000);
  afterAll(async () => { await session?.stop(); });

  it("reuses the seat when a signed-in guest replies then joins", () => {
    const reply = JSON.parse(session.sql(`select public.save_plan_invite_rsvp_reply(
      '${plan}',repeat('b',64),'Guest','going','${guest}',null,'Guest',
      repeat('c',64),repeat('d',64),repeat('e',64),now(),200)`));
    expect(reply.outcome).toBe("saved");
    expect(session.sql(`select public.join_plan_account_idempotent_atomic(
      '${plan}','${joined}','Guest',repeat('f',64),now(),true,
      repeat('1',64),repeat('2',64),'${user}')`)).toBe("joined");
    expect(session.sql(`select count(*) from public.plan_crew_members
      where plan_id='${plan}' and id <> '${host}' and membership_revoked_at is null`)).toBe("1");
  });
});
