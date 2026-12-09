import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asBrowserRole, asServiceRole, postgresSkipReason, startPostgres, type PostgresSession } from "./helpers/postgres";

const directory = join(process.cwd(), "supabase/migrations");
const filename = "20261209120000_0312_listing_rsvps.sql";
const a = "a3120000-0000-4000-8000-000000000001";
const b = "b3120000-0000-4000-8000-000000000002";
const c = "c3120000-0000-4000-8000-000000000003";
const key = '["quiz-existing-row","venue-existing-id","2026-12-10T19:00:00.000Z"]';

describe.skipIf(postgresSkipReason())("0312 listing RSVPs", () => {
  let pg: PostgresSession;
  const asService = (sql: string) => pg.sql(asServiceRole(sql));
  // Temporary grants prove the policies independently. Each probe rolls its grant back.
  const policyAsUser = (user: string, sql: string) => pg.sql(`begin;
    grant select, insert, update, delete on public.listing_rsvps to authenticated;
    ${asBrowserRole("authenticated", user, sql)}; rollback;`);
  beforeAll(async () => {
    pg = await startPostgres({ label: "listing-rsvps-0312" });
    pg.applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
    for (const file of readdirSync(directory).filter((name) => name.endsWith(".sql") && name < filename).sort()) {
      pg.applyFile(join(directory, file));
    }
  }, 180_000);
  afterAll(async () => pg?.stop());

  it("does not expose a listing answer before the migration", () => {
    expect(pg.sql("select to_regclass('public.listing_rsvps') is null")).toBe("t");
    pg.applyFile(join(directory, filename));
    pg.sql(`insert into auth.users(id) values ('${a}'),('${b}'),('${c}');
      insert into public.profiles(id,user_id,handle) values ('${a}','${a}','listingalice'),('${b}','${b}','listingbob'),('${c}','${c}','listingcarol');
      insert into public.follows(follower_id,followee_id) values ('${a}','${b}'),('${b}','${a}');`);
  });

  it("denies browser tables and RPCs while service-role writes and reads work", () => {
    for (const role of ["anon", "authenticated"] as const) {
      for (const user of [a, b, c]) {
        for (const sql of [
          "select * from public.listing_rsvps",
          `insert into public.listing_rsvps(user_id,occurrence_key,status) values ('${user}','${key}','going')`,
          "update public.listing_rsvps set status='maybe'",
          "delete from public.listing_rsvps",
          `select * from public.listing_going_counts(array['${key}'])`,
          `select * from public.read_listing_rsvps(array['${key}'],array['${user}']::uuid[])`,
        ]) expect(() => pg.sql(asBrowserRole(role, user, sql))).toThrow(/permission denied/);
      }
    }
    asService(`insert into public.listing_rsvps(user_id,occurrence_key,status) values ('${a}','${key}','going')`);
    asService(`insert into public.listing_rsvps(user_id,occurrence_key,status) values ('${a}','${key}','maybe')
      on conflict (user_id,occurrence_key) do update set status=excluded.status`);
    expect(asService("select status from public.listing_rsvps")).toBe("maybe");
    expect(asService("select count(*) from public.listing_rsvps")).toBe("1");
    expect(() => asService("update public.listing_rsvps set status='invented'")).toThrow();
    asService("update public.listing_rsvps set status='going'");
    expect(asService(`select status from public.read_listing_rsvps(array['${key}'],array['${a}']::uuid[])`)).toBe("going");
    expect(asService(`select going_count from public.listing_going_counts(array['${key}'])`)).toBe("1");
  });

  it("keeps owner and mate policies as a second defence without persisting browser grants", () => {
    expect(policyAsUser(a, "select count(*) from public.listing_rsvps")).toBe("1");
    expect(policyAsUser(b, "select count(*) from public.listing_rsvps")).toBe("1");
    expect(policyAsUser(c, "select count(*) from public.listing_rsvps")).toBe("0");
    expect(() => policyAsUser(b, `insert into public.listing_rsvps(user_id,occurrence_key,status) values ('${a}','different','going')`)).toThrow();
    expect(() => policyAsUser(a, `update public.listing_rsvps set user_id='${b}'`)).toThrow();
    policyAsUser(b, `update public.listing_rsvps set status='not_going' where user_id='${a}'`);
    policyAsUser(b, `delete from public.listing_rsvps where user_id='${a}'`);
    expect(asService("select status from public.listing_rsvps")).toBe("going");
    asService("update public.listing_rsvps set status='maybe'");
    expect(policyAsUser(b, "select count(*) from public.listing_rsvps")).toBe("0");
    asService("update public.listing_rsvps set status='going'");
    pg.sql(`insert into public.social_blocks(blocker_profile_id,blocked_profile_id) values ('${a}','${b}')`);
    expect(policyAsUser(b, "select count(*) from public.listing_rsvps")).toBe("0");
    pg.sql(`delete from public.social_blocks; delete from public.follows where follower_id='${a}'`);
    expect(policyAsUser(b, "select count(*) from public.listing_rsvps")).toBe("0");
    expect(pg.sql("select has_table_privilege('authenticated','public.listing_rsvps','select')")).toBe("f");
  });

  it("archives through 0306 and removes live answers and counts on account deletion", () => {
    pg.sql(`delete from auth.users where id='${a}'`);
    expect(pg.sql("select count(*) from public.listing_rsvps")).toBe("0");
    expect(pg.sql(`select count(*) from public.deleted_account_records where account_user_id='${a}' and source_table='listing_rsvps'`)).toBe("1");
    expect(pg.sql(`select count(*) from public.listing_going_counts(array['${key}'])`)).toBe("0");
  });

  it("rolls back and applies again", () => {
    pg.applyFile(join(directory, "rollback", filename.replace(".sql", "_rollback.sql")));
    expect(pg.sql("select to_regclass('public.listing_rsvps') is null")).toBe("t");
    pg.applyFile(join(directory, filename));
    expect(pg.sql("select relrowsecurity from pg_class where oid='public.listing_rsvps'::regclass")).toBe("t");
  });
});
