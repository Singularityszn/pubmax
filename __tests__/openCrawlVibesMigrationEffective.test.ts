import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { asBrowserRole, asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

const name = "20261210010200_0315_open_crawl_vibes";
const migrations = join(process.cwd(), "supabase/migrations");
const forward = join(migrations, `${name}.sql`);
const rollback = join(migrations, "rollback", `${name}_rollback.sql`);
const skipReason = postgresSkipReason();
const digest = "a".repeat(64);
let db: PostgresSession;

function service(statement: string): string { return db.sql(asServiceRole(statement)); }
function rpc(statement: string): Record<string, unknown> {
  return JSON.parse(service(`select public.${statement};`));
}
function person() {
  const user = randomUUID(), profile = randomUUID(), account = randomUUID();
  db.sql(`insert into auth.users(id) values ('${user}');
    insert into public.profiles(id,user_id,handle) values ('${profile}','${user}','vibe_${user.slice(0, 8)}');
    insert into public.private_social_accounts(id,clerk_user_id,supabase_user_id,profile_id)
      values ('${account}','clerk-${user}','${user}','${profile}');`);
  return { user, profile, account };
}
function plan(host: ReturnType<typeof person>) {
  const id = randomUUID();
  const token = createHash("sha256").update(id).digest("hex");
  db.sql(`insert into public.plans(id,title,start_time,status,owner_user_id,invite_token)
      values ('${id}','Vibe night',now()+interval '1 day','ready','${host.user}','${randomUUID().replaceAll("-", "")}');
    insert into public.plan_stops(plan_id,venue_id,venue_name,position) values ('${id}','vibe-pub','Vibe Pub',0);
    insert into public.plan_crew_members(plan_id,name,token_hash,status,user_id)
      values ('${id}','Host','${token}','in','${host.user}');`);
  return { id, token, key: randomUUID() };
}
function publish(host: ReturnType<typeof person>, night: ReturnType<typeof plan>, extra = "") {
  return `open_social_crew_with_plan_atomic('${host.account}','${night.id}','${night.token}',8,'vibe-pub',
    'Quiz then music','${night.key}','${digest}'${extra})`;
}
function listings(): Array<Record<string, unknown>> {
  return JSON.parse(service("select public.list_open_plan_crawls(now(),now()+interval '7 days',20);"));
}
const detail = (crew: string) => rpc(`read_social_crew_open_crawl('${crew}')`);
const optIn = (account: string, enabled: boolean) => service(
  `update public.private_social_accounts set open_to_new_people=${enabled} where id='${account}';`,
);
const columns = () => db.sql(`select count(*) from information_schema.columns where table_schema='public' and
  ((table_name='social_crews' and column_name in ('vibe_tags','new_faces_welcome')) or
   (table_name='private_social_accounts' and column_name='open_to_new_people'));`);

beforeAll(async () => {
  if (skipReason) return;
  db = await startMigratedPostgres({ label: "open-crawl-vibes" });
  db.applyFile(rollback);
});
afterAll(async () => db?.stop());

describe.skipIf(skipReason !== null)("open crawl vibes before, after and rollback on PostgreSQL", () => {
  it("keeps public crawls and approved members while enforcing current host consent and service-only writes", async () => {
    const host = person(), guest = person(), stranger = person();
    const oldNight = plan(host);
    const legacy = rpc(publish(host, oldNight));
    expect(legacy).toMatchObject({ ok: true, code: "created" });
    const legacyCrew = String(legacy.crew_id);
    expect(columns()).toBe("0");
    expect(detail(legacyCrew)).not.toHaveProperty("tags");

    db.applyFile(forward);
    expect(columns()).toBe("3");
    expect(service(`select open_to_new_people from public.private_social_accounts where id='${host.account}';`)).toBe("f");
    expect(detail(legacyCrew)).toMatchObject({ tags: [], newFacesWelcome: false });
    const night = plan(host);
    const call = publish(host, night, ",array['lively','quiz','alcohol-free-friendly'],true");
    expect(rpc(call)).toEqual({ ok: false, code: "invalid" });
    expect(db.sql(`select count(*) from public.social_crews where plan_id='${night.id}';`)).toBe("0");

    for (const role of ["anon", "authenticated"] as const) {
      const user = role === "anon" ? null : guest.user;
      expect((await db.attempt(asBrowserRole(role, user,
        `select open_to_new_people from public.private_social_accounts where id='${host.account}';`))).ok).toBe(false);
      expect((await db.attempt(asBrowserRole(role, user,
        `update public.private_social_accounts set open_to_new_people=true where id='${host.account}';`))).ok).toBe(false);
      expect((await db.attempt(asBrowserRole(role, user, `select public.${call};`))).ok).toBe(false);
    }
    optIn(host.account, true);
    expect(rpc(publish(stranger, night, ",array['quiz'],true"))).toEqual({ ok: false, code: "invalid" });
    optIn(stranger.account, true);
    expect(rpc(publish(stranger, night, ",array['quiz'],true"))).toMatchObject({ ok: false });
    expect(db.sql(`select count(*) from public.social_crews where plan_id='${night.id}';`)).toBe("0");

    for (const tags of ["array['invented']", "array['quiz','quiz']", "array['quiz','music','quiet','lively']", "null::text[]"]) {
      expect(rpc(publish(host, plan(host), `,${tags},true`))).toEqual({ ok: false, code: "invalid" });
    }
    const opened = rpc(call);
    expect(opened).toMatchObject({ ok: true, code: "created" });
    const crew = String(opened.crew_id);
    expect(rpc(call)).toMatchObject({ ok: true, code: "replayed", crew_id: crew });
    expect(detail(crew)).toMatchObject({ tags: ["lively", "quiz", "alcohol-free-friendly"], newFacesWelcome: true });
    expect(listings().find(row => row.crewId === crew)?.newFacesWelcome).toBe(true);

    const requested = rpc(`request_social_crew_join_atomic('${guest.account}','${crew}','pending','${randomUUID()}','${digest}')`);
    expect(requested).toMatchObject({ ok: true });
    expect(db.sql(`select count(*) from public.social_crew_members where crew_id='${crew}' and social_account_id='${guest.account}' and state='active';`)).toBe("0");
    expect(rpc(`decide_social_crew_join_request_atomic('${host.account}','${crew}','${requested.request_id}','accepted','${randomUUID()}','${digest}')`))
      .toMatchObject({ ok: true, code: "accepted" });

    optIn(host.account, false);
    expect(detail(crew).newFacesWelcome).toBe(false);
    expect(listings().find(row => row.crewId === crew)?.newFacesWelcome).toBe(false);
    expect(listings().some(row => row.crewId === legacyCrew)).toBe(true);
    expect(db.sql(`select new_faces_welcome from public.social_crews where id='${crew}';`)).toBe("t");
    expect(db.sql(`select count(*) from public.social_crew_members where crew_id='${crew}' and social_account_id='${guest.account}' and state='active';`)).toBe("1");
    expect(rpc(publish(host, plan(host), ",array['quiz'],true"))).toEqual({ ok: false, code: "invalid" });
    expect(rpc(publish(host, plan(host), ",array['quiz'],false"))).toMatchObject({ ok: true, code: "created" });
    expect(rpc(`request_social_crew_join_atomic('${stranger.account}','${crew}','pending','${randomUUID()}','${digest}')`)).toMatchObject({ ok: true });
    optIn(host.account, true);
    expect(detail(crew).newFacesWelcome).toBe(true);
    expect(listings().find(row => row.crewId === crew)?.newFacesWelcome).toBe(true);

    service(`select public.set_social_block('${host.profile}','${stranger.profile}',true);`);
    const visible = JSON.parse(service(`select public.filter_open_crawl_ids('${stranger.account}',array['${crew}']::uuid[]);`));
    expect(visible).toEqual([]);
    service(`update public.private_social_accounts set ownership_state='suspended' where id='${stranger.account}';`);
    expect(service(`select open_to_new_people from public.private_social_accounts where id='${stranger.account}';`)).toBe("f");

    db.applyFile(rollback);
    expect(columns()).toBe("0");
    expect(detail(crew)).not.toHaveProperty("newFacesWelcome");
    expect(detail(crew)).not.toHaveProperty("tags");
    expect(listings().some(row => row.crewId === crew)).toBe(true);
    expect(db.sql(`select count(*) from public.social_crew_members where crew_id='${crew}' and social_account_id='${guest.account}' and state='active';`)).toBe("1");
    expect((await db.attempt(asServiceRole(`select public.${call};`))).ok).toBe(false);
    expect(rpc(publish(host, plan(host)))).toMatchObject({ ok: true, code: "created" });
    db.applyFile(forward);
    expect(detail(crew)).toMatchObject({ tags: [], newFacesWelcome: false });
  });
});
