import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

const migrations = join(process.cwd(), "supabase/migrations");
const name = "20261204200000_0301_crew_see_again_without_age";
const forward = join(migrations, name + ".sql");
const rollback = join(migrations, "rollback", name + "_rollback.sql");
const skipReason = postgresSkipReason();

let db: PostgresSession;

beforeAll(async () => {
  if (skipReason) return;
  db = await startMigratedPostgres({ label: "crew-see-again-without-age" });
}, 300_000);

afterAll(async () => db?.stop());

function service(statement: string): string {
  return db.sql(asServiceRole(statement));
}

describe.skipIf(skipReason !== null)("Crew see-again without an age question", () => {
  it("allows attended Crew members to reconnect without age evidence while retaining safety checks", () => {
    const person = (handle: string) => {
      const user = db.sql(`select gen_random_uuid();`);
      const profile = db.sql(`select gen_random_uuid();`);
      const account = db.sql(`select gen_random_uuid();`);
      db.sql(`insert into auth.users(id) values ('${user}');
        insert into public.profiles(id,user_id,handle) values ('${profile}','${user}','${handle}');
        insert into public.private_social_accounts(id,clerk_user_id,supabase_user_id,profile_id)
          values ('${account}','legacy-${handle}','${user}','${profile}');`);
      return { user, profile, account };
    };
    const host = person("agefreehost");
    const member = person("agefreemember");
    const mate = person("agefreemate");
    const absent = person("agefreeabsent");
    const plan = db.sql(`select gen_random_uuid();`);
    db.sql(`insert into public.private_account_identities(user_id,full_name,date_of_birth)
        values ('${mate.user}','Private name',current_date-interval '16 years');
      insert into public.adult_self_assertions(user_id) values ('${mate.user}');
      insert into public.plans(id,title,start_time,status,owner_user_id)
        values ('${plan}','A night out',now()+interval '1 day','ready','${host.user}');
      insert into public.plan_stops(plan_id,venue_id,venue_name,position)
        values ('${plan}','venue-one','Venue One',0);
      insert into public.plan_crew_members(plan_id,name,token_hash,status,joined_at,updated_at,can_collaborate,user_id)
        values ('${plan}','Host',repeat('8',64),'in',now()-interval '1 minute',now(),true,'${host.user}');`);
    const crew = service(`select public.create_social_crew_atomic(
      '${host.account}','${plan}',repeat('8',64),'open','agefree-create-key',repeat('a',64)
    ) ->> 'crew_id';`);
    const members = [member, mate, absent].map((who, i) => {
      const request = service(`select public.request_social_crew_join_atomic(
        '${who.account}','${crew}','pending','agefree-request-key-${i}',repeat('a',64)
      ) ->> 'request_id';`);
      expect(service(`select public.decide_social_crew_join_request_atomic(
        '${host.account}','${crew}','${request}','accepted','agefree-accept-key-${i}',repeat('a',64)
      ) ->> 'code';`)).toBe("accepted");
      return db.sql(`select id from public.social_crew_members
        where crew_id='${crew}' and social_account_id='${who.account}';`);
    });
    db.sql(`update public.plans set start_time=now()-interval '1 hour' where id='${plan}';`);
    for (const id of members.slice(0, 2)) {
      expect(service(`select public.attest_social_crew_attendance_atomic(
        '${host.account}','${crew}','${id}','attended',0,'agefree-attend-${id}',repeat('a',64)
      ) ->> 'ok';`)).toBe("true");
    }
    db.sql(`update public.plans set start_time=now()-interval '13 hours' where id='${plan}';`);
    const read = (who: typeof member) => JSON.parse(service(`select public.read_social_crew_see_again(
      '${who.account}','${who.profile}','${crew}');`) || "null");
    const choose = (who: typeof member, target: string) => JSON.parse(service(`select public.write_social_crew_see_again(
      '${who.account}','${who.profile}','${crew}','${target}','friendship','choose',true);`));

    db.applyFile(rollback);
    expect(read(member)).toBeNull();
    expect(read(mate)).toBeNull();
    expect(choose(member, members[1]!)).toEqual({ ok: true });
    expect(db.sql(`select count(*) from public.social_crew_see_again_choices where crew_id='${crew}';`)).toBe("0");

    db.applyFile(forward);
    expect(read(member).items).toEqual([{ memberId: members[1], handle: "agefreemate", choice: "none", mutual: false }]);
    expect(read(mate).items).toEqual([{ memberId: members[0], handle: "agefreemember", choice: "none", mutual: false }]);
    expect(read(absent)).toBeNull();
    expect(service(`select public.read_social_crew_see_again('${member.account}','${mate.profile}','${crew}');`)).toBe("");
    expect(choose(member, members[1]!)).toEqual({ ok: true });
    expect(read(member).items[0]).toMatchObject({ choice: "chosen", mutual: false });
    expect(choose(mate, members[0]!)).toEqual({ ok: true });
    for (const [who, target] of [[member, members[1]!], [mate, members[0]!]] as const) {
      expect(read(who).items[0].mutual).toBe(true);
      expect(JSON.parse(service(`select public.export_visible_crew_see_again('${who.user}',10);`)))
        .toEqual([{ crewId: crew, memberId: target, context: "friendship" }]);
    }
    expect(JSON.parse(service(`select public.purge_expired_social_crew_see_again(1000);`))).toMatchObject({ ok: true });
    expect(read(member).items[0].mutual).toBe(true);
    service(`select public.set_social_block('${mate.profile}','${member.profile}',true);`);
    expect(read(member).items).toEqual([]);
    expect(read(mate).items).toEqual([]);
    expect(JSON.parse(service(`select public.export_visible_crew_see_again('${member.user}',10);`))).toEqual([]);

    db.applyFile(rollback);
    expect(read(member)).toBeNull();
    expect(read(mate)).toBeNull();
    db.applyFile(forward);
  });
});
