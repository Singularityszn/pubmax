import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { postgresSkipReason, startPostgres, type PostgresSession } from "./helpers/postgres";

const migrations = join(process.cwd(), "supabase/migrations");
const forward = "20261206130000_0310_plan_cover_image.sql";
const rollback = join(migrations, "rollback", forward.replace(".sql", "_rollback.sql"));
const plan = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000009";
const key = `plan-covers/${plan}/20000000-0000-4000-8000-000000000002.jpg`;
const stored = `select coalesce(cover_object_key,'none') from public.plans where id='${plan}'`;
const hostHash = "repeat('a',64)";
const guestHash = "repeat('b',64)";

describe.skipIf(postgresSkipReason() !== null)("a Plan cover photo (0310)", () => {
  let database: PostgresSession;
  const setCover = (hash: string, value: string | null, id = plan) =>
    JSON.parse(database.sql(`select public.set_plan_cover('${id}',${hash},${value === null ? "null" : `'${value}'`})`));

  beforeAll(async () => {
    database = await startPostgres({ label: "plan-cover-0310" });
    database.applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
    for (const name of readdirSync(migrations).filter((name) => name.endsWith(".sql") && name < forward).sort()) {
      database.applyFile(join(migrations, name));
    }
    database.sql(`insert into public.plans(id,title,start_time) values
        ('${plan}','Cover night',now()+interval '1 day'),('${other}','Other night',now()+interval '1 day');
      insert into public.plan_crew_members(plan_id,name,token_hash,joined_at,updated_at) values
        ('${plan}','Host',${hostHash},now()-interval '2 hours',now()),
        ('${plan}','Guest',${guestHash},now()-interval '1 hour',now()),
        ('${other}','Stranger',repeat('c',64),now(),now());`);
  }, 600_000);

  afterAll(async () => database?.stop());

  it("holds no cover before, lets only the host set one after, and the rollback keeps the Plan", async () => {
    expect((await database.attempt("select cover_object_key from public.plans")).ok).toBe(false);
    expect((await database.attempt(`select public.set_plan_cover('${plan}',${hostHash},'${key}')`)).ok).toBe(false);

    database.applyFile(join(migrations, forward));
    expect(database.sql(stored)).toBe("none");

    // A guest, a stranger's seat, an unknown seat and an unknown Plan all read one refusal, and nothing moves.
    for (const hash of [guestHash, "repeat('c',64)", "repeat('d',64)"]) {
      expect(setCover(hash, key)).toEqual({ error: "forbidden" });
    }
    expect(setCover(hostHash, key, "10000000-0000-4000-8000-0000000000ff")).toEqual({ error: "forbidden" });
    expect(database.sql(stored)).toBe("none");

    // The host may only name an object in this Plan's own folder.
    for (const bad of [`plan-covers/${other}/20000000-0000-4000-8000-000000000002.jpg`, "avatars/x/y.jpg", `${key}/../x`]) {
      expect(setCover(hostHash, bad)).toEqual({ error: "invalid" });
    }
    expect((await database.attempt(
      `update public.plans set cover_object_key='plan-covers/${other}/20000000-0000-4000-8000-000000000002.jpg' where id='${plan}'`,
    )).ok).toBe(false);

    expect(setCover(hostHash, key)).toEqual({ coverObjectKey: key, previousObjectKey: null });
    expect(database.sql(stored)).toBe(key);
    expect(setCover(guestHash, null)).toEqual({ error: "forbidden" });
    expect(database.sql(stored)).toBe(key);

    // No browser role reads the column or runs the function.
    for (const role of ["anon", "authenticated"]) {
      expect(database.sql(`select has_column_privilege('${role}','public.plans','cover_object_key','select')
        or has_column_privilege('${role}','public.plans','cover_object_key','update')
        or has_function_privilege('${role}','public.set_plan_cover(uuid,text,text)','execute')`)).toBe("f");
    }
    expect(database.sql("select has_function_privilege('service_role','public.set_plan_cover(uuid,text,text)','execute')")).toBe("t");

    expect(setCover(hostHash, null)).toEqual({ coverObjectKey: null, previousObjectKey: key });
    expect(database.sql(stored)).toBe("none");

    // A host whose seat ended hands the cover to the earliest live seat, as the app reads the role.
    database.sql(`update public.plan_crew_members set membership_revoked_at=now() where token_hash=${hostHash}`);
    expect(setCover(hostHash, key)).toEqual({ error: "forbidden" });
    expect(setCover(guestHash, key)).toEqual({ coverObjectKey: key, previousObjectKey: null });

    database.applyFile(rollback);
    expect((await database.attempt("select cover_object_key from public.plans")).ok).toBe(false);
    expect(database.sql(`select title from public.plans where id='${plan}'`)).toBe("Cover night");
  });
});
