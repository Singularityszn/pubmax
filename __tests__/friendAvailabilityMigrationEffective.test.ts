import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asBrowserRole, asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

const migration = "20261231193153_0353_friend_availability";
const owner = "03530000-0000-4000-8000-000000000001";
const viewer = "03530000-0000-4000-8000-000000000002";
const other = "03530000-0000-4000-8000-000000000003";
const today = "(now() at time zone 'Europe/London')::date";
const save = (expected = "null", target = viewer) =>
  `select public.replace_friend_availability('${owner}',${expected},array['${target}']::uuid[],array[${today}],'brixton')`;
const read = (id: string) => `select public.friend_availability_for('${id}')`;

describe.skipIf(postgresSkipReason())("chosen availability audience", () => {
  let db: PostgresSession;
  beforeAll(async () => {
    db = await startMigratedPostgres({ label: "friend-availability" });
    db.sql(`
      insert into auth.users(id) values ('${owner}'), ('${viewer}'), ('${other}');
      insert into public.profiles(id, user_id, handle) values
        ('${owner}', '${owner}', 'ava'), ('${viewer}', '${viewer}', 'ben'), ('${other}', '${other}', 'cam');
      insert into public.follows(follower_id, followee_id) values
        ('${owner}', '${viewer}'), ('${viewer}', '${owner}'), ('${owner}', '${other}');
    `);
  });
  afterAll(async () => db?.stop());

  it("closes browser roles, atomically replaces a selection and retires grants on either lost follow, block or departure", async () => {
    const served = (stmt: string) => db.sql(asServiceRole(stmt));
    const count = () => db.sql("select count(*) from pubmax_private.friend_availability");
    for (const role of ["anon", "authenticated"] as const) {
      for (const sql of [read(owner), save(), "select * from pubmax_private.friend_availability"]) {
        expect(db.expectRefusal(asBrowserRole(role, role === "anon" ? null : owner, sql))).toMatch(/permission denied/);
      }
    }
    expect(db.expectRefusal("set role posthog_reader; " + read(viewer))).toMatch(/permission denied/);
    const writes = await db.concurrentResults([asServiceRole(save()), asServiceRole(save())]);
    expect(writes.sort()).toEqual(["f", "t"]);
    expect(count()).toBe("1");
    expect(served(read(other))).toBe("[]");
    const [{ revision }] = JSON.parse(served(read(viewer)));
    expect(served(save())).toBe("f");
    expect(served(save(`'${revision}'`, other))).toBe("f");
    expect(JSON.parse(served(read(viewer)))[0].revision).toBe(revision);
    expect(served(save(`'${revision}'`))).toBe("t");
    db.sql(`delete from public.follows where follower_id = '${viewer}'`);
    expect(count()).toBe("0");
    db.sql(`insert into public.follows(follower_id,followee_id) values ('${viewer}', '${owner}')`);
    expect(served(read(viewer))).toBe("[]");
    expect(served(save())).toBe("t");
    db.sql(`insert into public.social_blocks values ('${viewer}', '${owner}', now())`);
    expect(count()).toBe("0");
    expect(served(save())).toBe("f");
    db.sql("delete from public.social_blocks");
    expect(served(save())).toBe("t");
    db.sql(`update pubmax_private.friend_availability set days = array[${today} - 1]`);
    expect(served(read(viewer))).toBe("[]");
    db.sql(db.sql("select command from cron.job where jobname = 'pubmax-prune-friend-availability'"));
    expect(count()).toBe("0");
    expect(served(save())).toBe("t");
    db.sql(`delete from auth.users where id = '${owner}'`);
    expect(count()).toBe("0");
    const dir = join(process.cwd(), "supabase/migrations");
    db.applyFile(join(dir, "rollback", migration + "_rollback.sql"));
    expect(db.sql("select to_regclass('pubmax_private.friend_availability') is null")).toBe("t");
    expect(db.sql("select count(*) from cron.job where jobname = 'pubmax-prune-friend-availability'")).toBe("0");
    db.applyFile(join(dir, migration + ".sql"));
    expect(count()).toBe("0");
  });
});
