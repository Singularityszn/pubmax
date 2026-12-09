import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asBrowserRole, postgresSkipReason, startPostgres, type PostgresSession } from "./helpers/postgres";

const directory = join(process.cwd(), "supabase/migrations");
const filename = "20261209120000_0312_listing_rsvps.sql";
const a = "a3120000-0000-4000-8000-000000000001";
const b = "b3120000-0000-4000-8000-000000000002";
const c = "c3120000-0000-4000-8000-000000000003";
const key = '["quiz-existing-row","venue-existing-id","2026-12-10T19:00:00.000Z"]';

describe.skipIf(postgresSkipReason())("0312 listing RSVPs", () => {
  let pg: PostgresSession;
  const asUser = (user: string, sql: string) => pg.sql(asBrowserRole("authenticated", user, sql));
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

  it("permits only own writes, keeps one answer and rejects invalid statuses", () => {
    asUser(a, `insert into public.listing_rsvps(user_id,occurrence_key,status) values ('${a}','${key}','going')`);
    expect(() => asUser(b, `insert into public.listing_rsvps(user_id,occurrence_key,status) values ('${a}','different','going')`)).toThrow();
    asUser(b, `update public.listing_rsvps set status='not_going' where user_id='${a}'`);
    expect(pg.sql(`select status from public.listing_rsvps where user_id='${a}'`)).toBe("going");
    expect(() => asUser(a, `update public.listing_rsvps set user_id='${b}'`)).toThrow();
    expect(() => asUser(a, `update public.listing_rsvps set status='invented'`)).toThrow();
    asUser(a, `update public.listing_rsvps set status='maybe'`);
    expect(asUser(a, "select count(*) from public.listing_rsvps")).toBe("1");
    expect(asUser(b, "select count(*) from public.listing_rsvps")).toBe("0");
    asUser(a, `update public.listing_rsvps set status='going'`);
  });

  it("shows mates only going rows and strangers only counts, with blocks effective immediately", () => {
    expect(asUser(b, "select count(*) from public.listing_rsvps")).toBe("1");
    expect(asUser(c, "select count(*) from public.listing_rsvps")).toBe("0");
    expect(() => pg.sql(asBrowserRole("anon", null, "select * from public.listing_rsvps"))).toThrow();
    for (const role of ["anon", "authenticated"] as const) {
      expect(pg.sql(asBrowserRole(role, c, `select going_count from public.listing_going_counts(array['${key}'])`))).toBe("1");
    }
    asUser(b, `delete from public.listing_rsvps where user_id='${a}'`);
    expect(pg.sql("select count(*) from public.listing_rsvps")).toBe("1");
    pg.sql(`insert into public.social_blocks(blocker_profile_id,blocked_profile_id) values ('${a}','${b}')`);
    expect(asUser(b, "select count(*) from public.listing_rsvps")).toBe("0");
    pg.sql(`delete from public.social_blocks; delete from public.follows where follower_id='${a}'`);
    expect(asUser(b, "select count(*) from public.listing_rsvps")).toBe("0");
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
