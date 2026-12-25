import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { asBrowserRole, asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

const name = "20261216140000_0324_crew_places_and_meeting_note";
const migrations = join(process.cwd(), "supabase/migrations");
const skipReason = postgresSkipReason();
const digest = "a".repeat(64);
const missing = { ok: false, code: "not_found" };
let db: PostgresSession;

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const call = (statement: string) => asServiceRole(`select to_jsonb(public.${statement})::text`);
function rpc(statement: string) {
  const answer = db.sql(call(statement));
  return answer ? JSON.parse(answer) : null;
}

function person() {
  const user = randomUUID(), profile = randomUUID(), account = randomUUID();
  db.sql(`insert into auth.users(id) values ('${user}');
    insert into public.profiles(id,user_id,handle) values ('${profile}','${user}','pub_${user.slice(0, 8)}');
    insert into public.private_social_accounts(id,clerk_user_id,supabase_user_id,profile_id)
      values ('${account}','clerk-${user}','${user}','${profile}');`);
  return { user, profile, account };
}
type Person = ReturnType<typeof person>;

/** A host, one guest who used a private invite, and one guest who also replied Going. */
function team(capacity: number, invited?: Person) {
  const host = person(), plan = randomUUID(), usedInvite = randomUUID(), going = randomUUID();
  db.sql(`insert into public.plans(id,title,start_time,status,owner_user_id,invite_token)
      values ('${plan}','Quiz night',now()+interval '1 day','ready','${host.user}','${randomUUID().replaceAll("-", "")}');
    insert into public.plan_stops(plan_id,venue_id,venue_name,position) values ('${plan}','pub','The Island Queen',0);
    insert into public.plan_crew_members(plan_id,name,token_hash,user_id) values ('${plan}','Host','${hash(plan)}','${host.user}');
    insert into public.plan_crew_members(id,plan_id,name,token_hash,user_id,joined_at) values
      ('${usedInvite}','${plan}','Sam Invited','${hash(usedInvite)}',${invited ? `'${invited.user}'` : "null"},now()+interval '1 second'),
      ('${going}','${plan}','Priya Going','${hash(going)}',null,now()+interval '2 seconds');
    insert into public.plan_invite_rsvps(plan_id,submitter_hash,display_name,status,member_id)
      values ('${plan}','${hash(going)}','Priya Going','going','${going}');`);
  const opened = rpc(`open_social_crew_with_plan_atomic('${host.account}','${plan}','${hash(plan)}',${capacity},'pub',
    'One more for the quiz','${randomUUID()}','${digest}')`);
  expect(opened).toMatchObject({ ok: true, code: "created" });
  return { host, plan, crew: opened.crew_id as string, usedInvite };
}

const askCall = (guest: Person, crew: string) =>
  `request_social_crew_join_with_invite_atomic('${guest.account}','${crew}','pending','${randomUUID()}','${digest}','',null)`;
const ask = (guest: Person, crew: string) => rpc(askCall(guest, crew));
const acceptCall = (host: Person, crew: string, request: string) =>
  `decide_social_crew_join_request_atomic('${host.account}','${crew}','${request}','accepted','${randomUUID()}','${digest}')`;
const snapshot = (viewer: Person, crew: string) =>
  rpc(`read_social_crew_snapshot('${viewer.account}','${viewer.profile}','${crew}')`);
const readNote = (viewer: Person, crew: string) =>
  rpc(`read_social_crew_meeting_note('${viewer.account}','${viewer.profile}','${crew}')`);
const saveNote = (actor: Person, crew: string, note: string | null, revision: number) =>
  rpc(`set_social_crew_meeting_note('${actor.account}','${actor.profile}','${crew}',${note === null ? "null" : `'${note}'`},${revision})`);

describe.skipIf(skipReason !== null)("crew places and meeting note on PostgreSQL", () => {
  beforeAll(async () => {
    db = await startMigratedPostgres({ label: "crew-places-0324" });
    db.applyFile(join(migrations, "rollback", `${name}_rollback.sql`));
  }, 300_000);
  afterAll(async () => { await db?.stop(); });

  it("gives the meeting note to current members only, and lets only the host write it", async () => {
    const guest = person(), stranger = person();
    const { host, crew } = team(5);
    const note = "By the window. Look for the red scarf.";
    expect(saveNote(stranger, crew, note, 0)).toEqual({ code: "not_found" });
    expect(saveNote(host, crew, note, 0)).toEqual({ note, revision: 1 });
    expect(saveNote(host, crew, "Another", 0)).toEqual({ code: "conflict" });
    expect(saveNote(host, crew, "x".repeat(281), 1)).toEqual({ code: "invalid" });

    const asked = ask(guest, crew);
    expect(readNote(stranger, crew)).toBeNull();
    expect(readNote(guest, crew)).toBeNull();
    for (const surface of [
      snapshot(guest, crew), rpc(`read_social_crew_share_card('${crew}')`), rpc(`read_social_crew_open_crawl('${crew}')`),
      rpc(`read_social_crew_public_preview('${crew}')`), rpc(`read_crawl_admission('${crew}','${guest.account}','',null)`),
      rpc("list_open_plan_crawls(now(),now()+interval '2 days',50)"),
    ]) expect(JSON.stringify(surface)).not.toContain("red scarf");

    expect(rpc(acceptCall(host, crew, asked.request_id))).toMatchObject({ code: "accepted" });
    expect(readNote(guest, crew)).toEqual({ note, revision: 1 });
    expect(saveNote(guest, crew, "Mine now", 1)).toEqual({ code: "not_found" });
    expect(rpc(`leave_social_crew_atomic('${guest.account}','${crew}','${randomUUID()}','${digest}')`)).not.toEqual(missing);
    expect(readNote(guest, crew)).toBeNull();

    for (const role of ["anon", "authenticated"] as const) {
      const user = role === "anon" ? null : guest.user;
      for (const statement of [
        `select meeting_note from public.social_crews where id='${crew}'`,
        `select public.read_social_crew_meeting_note('${host.account}','${host.profile}','${crew}')`,
        `select public.set_social_crew_meeting_note('${host.account}','${host.profile}','${crew}','Hi',1)`,
      ]) expect((await db.attempt(asBrowserRole(role, user, statement))).ok, `${role}: ${statement}`).toBe(false);
    }
  });
});
