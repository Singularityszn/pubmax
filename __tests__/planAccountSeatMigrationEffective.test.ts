import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { postgresSkipReason, startPostgres, type PostgresSession } from "./helpers/postgres";

const migrations = join(process.cwd(), "supabase/migrations");
const forward = "20261205140000_0304_plan_account_invite_seat.sql";
const followup = "20261205160000_0306_plan_account_host_reply_and_invite_reuse.sql";
const rollback = join(migrations, "rollback", forward.replace(".sql", "_rollback.sql"));
const followupRollback = join(migrations, "rollback", followup.replace(".sql", "_rollback.sql"));
const applied = readdirSync(migrations).filter((name) => name.endsWith(".sql") && name <= followup).sort();
const skip = postgresSkipReason();
const plan = "10000000-0000-4000-8000-000000000001";
const host = "20000000-0000-4000-8000-000000000002";
const user = "30000000-0000-4000-8000-000000000003";
const guest = "40000000-0000-4000-8000-000000000004";
const joined = "50000000-0000-4000-8000-000000000005";
const other = "80000000-0000-4000-8000-000000000008";
const ownerAccount = "91000000-0000-4000-8000-000000000001";
const otherAccount = "92000000-0000-4000-8000-000000000002";
let session: PostgresSession;

function reply(): string {
  return `select public.save_plan_account_invite_reply('${plan}',repeat('b',64),'Guest','going','${guest}',null,
    'Guest',repeat('c',64),repeat('d',64),repeat('e',64),now(),200,'${user}')`;
}
function joinSql(member: string, key: string): string {
  return `select public.join_plan_account_seat_atomic('${plan}','${member}','Guest',repeat('c',64),now(),true,
    repeat('${key}',64),repeat('${key}',64),'${user}',repeat('b',64),repeat('f',64))`;
}
function seats(): string {
  return session.sql(`select count(*) from public.plan_crew_members
    where plan_id='${plan}' and id <> '${host}' and membership_revoked_at is null`);
}

describe.skipIf(skip !== null)("account RSVP and Join share a seat", () => {
  beforeAll(async () => {
    session = await startPostgres({ label: "account-seat", database: "pubmax_account_seat" });
    session.applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
    for (const name of applied) session.applyFile(join(migrations, name));
    session.sql(`insert into auth.users(id) values ('${user}'),('${other}');
      insert into public.profiles(id,user_id,handle) values
        ('93000000-0000-4000-8000-000000000003','${user}','seatowner'),('94000000-0000-4000-8000-000000000004','${other}','seatother');
      insert into public.private_social_accounts(id,clerk_user_id,supabase_user_id,profile_id) values
        ('${ownerAccount}','clerk-seat-owner','${user}','93000000-0000-4000-8000-000000000003'),
        ('${otherAccount}','clerk-seat-other','${other}','94000000-0000-4000-8000-000000000004')`);
  }, 600_000);
  beforeEach(() => {
    session.sql(`delete from public.social_crews where plan_id='${plan}';
      delete from public.plans where id='${plan}';
      insert into public.plans(id,title,start_time) values ('${plan}','Test',now()+interval '1 day');
      insert into public.plan_crew_members(id,plan_id,name,token_hash,joined_at,updated_at)
      values ('${host}','${plan}','Host',repeat('a',64),now()-interval '1 hour',now());`);
  });
  afterAll(async () => { await session?.stop(); });

  it.each(["rsvp-first", "join-first"] as const)("reuses one seat in %s order", (order) => {
    if (order === "rsvp-first") {
      expect(JSON.parse(session.sql(reply())).outcome).toBe("saved");
      expect(session.sql(joinSql(joined, "1"))).toBe("joined");
    } else {
      expect(session.sql(joinSql(joined, "1"))).toBe("joined");
      expect(JSON.parse(session.sql(reply())).outcome).toBe("saved");
    }
    expect(seats()).toBe("1");
    expect(session.sql(`select count(*) from public.plan_invite_rsvps r join public.plan_crew_members m
      on m.id=r.member_id where r.plan_id='${plan}' and m.user_id='${user}' and m.membership_revoked_at is null`)).toBe("1");
  });

  it.each(["going", "maybe", "declined"] as const)("accepts a first %s reply from an existing member", (status) => {
    expect(session.sql(joinSql(joined, "1"))).toBe("joined");
    const result = JSON.parse(session.sql(`select public.save_plan_account_invite_reply(
      '${plan}',repeat('b',64),'Guest','${status}','${guest}','${joined}',
      'Guest',repeat('c',64),repeat('d',64),repeat('e',64),now(),200,'${user}')`));
    expect(result.outcome).toBe("saved");
    expect(result.is_update).toBe(false);
    expect(session.sql(`select status from public.plan_invite_rsvps where plan_id='${plan}'`)).toBe(status);
    expect(seats()).toBe(status === "going" ? "1" : "0");
    if (status === "going") {
      expect(session.sql(`select member_id from public.plan_invite_rsvps where plan_id='${plan}'`)).toBe(joined);
    }
  });

  it.each(["going", "maybe", "declined"] as const)("updates an earlier reply to %s after joining", (status) => {
    expect(JSON.parse(session.sql(reply().replace("'going'", "'maybe'"))).outcome).toBe("saved");
    expect(session.sql(joinSql(joined, "1"))).toBe("joined");
    const result = JSON.parse(session.sql(`select public.save_plan_account_invite_reply(
      '${plan}',repeat('b',64),'Guest','${status}','${guest}','${joined}',
      'Guest',repeat('c',64),repeat('d',64),repeat('e',64),now(),200,'${user}')`));
    expect(result.outcome).toBe("saved");
    expect(session.sql(`select status from public.plan_invite_rsvps where plan_id='${plan}'`)).toBe(status);
    expect(seats()).toBe(status === "going" ? "1" : "0");
  });

  it.each(["maybe", "declined"] as const)("removes the account seat for %s without a capability", (status) => {
    expect(session.sql(joinSql(joined, "1"))).toBe("joined");
    expect(JSON.parse(session.sql(reply().replace("'going'", `'${status}'`))).outcome).toBe("saved");
    expect(seats()).toBe("0");
    expect(session.sql(`select status from public.plan_invite_rsvps where plan_id='${plan}'`)).toBe(status);
  });

  it.each(["going", "maybe"] as const)("answers the host account's own %s reply with a host refusal and writes nothing", (status) => {
    session.sql(`update public.plan_crew_members set user_id='${user}' where id='${host}'`);
    expect(JSON.parse(session.sql(reply().replace("'going'", `'${status}'`))).outcome).toBe("host");
    expect(session.sql(`select count(*) from public.plan_invite_rsvps where plan_id='${plan}'`)).toBe("0");
    expect(seats()).toBe("0");
  });

  it("serializes concurrent joins and rejects changed replays", async () => {
    const results = await session.concurrentResults([joinSql(guest, "1"), joinSql(joined, "2")]);
    expect(results).toEqual(["joined", "joined"]);
    expect(seats()).toBe("1");
    expect(session.sql(joinSql(guest, "1"))).toBe("replayed");
    expect(session.sql(joinSql(guest, "1").replace(`repeat('1',64),'${user}'`, `repeat('3',64),'${user}'`))).toBe("conflict");
  });

  it("reconciles a verified legacy reply without deleting linked content", () => {
    session.sql(`insert into public.plan_crew_members(id,plan_id,name,token_hash,joined_at,updated_at,user_id)
      values ('${guest}','${plan}','Guest',repeat('c',64),now()-interval '30 minutes',now(),null),
      ('${joined}','${plan}','Guest',repeat('f',64),now()-interval '20 minutes',now(),'${user}');
      insert into public.plan_invite_rsvps(plan_id,submitter_hash,display_name,status,member_id)
      values('${plan}',repeat('b',64),'Guest','going','${guest}');
      insert into public.plan_member_group_prefs(id,plan_id,member_id,budget_band,atmosphere_chip,idempotency_key,created_at,updated_at)
      values('60000000-0000-4000-8000-000000000006','${plan}','${joined}','standard','cosy','pref',now(),now());`);
    expect(session.sql(joinSql(joined, "1"))).toBe("joined");
    expect(seats()).toBe("1");
    expect(session.sql(`select member_id from public.plan_invite_rsvps where plan_id='${plan}'`)).toBe(guest);
    expect(session.sql(`select count(*) from public.plan_member_group_prefs where member_id='${joined}'`)).toBe("1");
    expect(session.sql(`select membership_revoked_at is not null from public.plan_crew_members where id='${joined}'`)).toBe("t");
  });

  it("relinks a revoked legacy reply to the account's active seat", () => {
    session.sql(`insert into public.plan_crew_members(id,plan_id,name,token_hash,joined_at,updated_at,user_id,membership_revoked_at)
      values ('${guest}','${plan}','Guest',repeat('c',64),now()-interval '30 minutes',now(),null,now()),
      ('${joined}','${plan}','Guest',repeat('f',64),now()-interval '20 minutes',now(),'${user}',null);
      insert into public.plan_invite_rsvps(plan_id,submitter_hash,display_name,status,member_id)
      values('${plan}',repeat('b',64),'Guest','going','${guest}');`);
    expect(JSON.parse(session.sql(reply())).outcome).toBe("saved");
    expect(seats()).toBe("1");
    expect(session.sql(`select member_id from public.plan_invite_rsvps where plan_id='${plan}'`)).toBe(joined);
  });

  it("claims a previously anonymous join on a matching retry", () => {
    const anonymousHash = `encode(extensions.digest(convert_to('{"name":"Guest","collaborationAuthorized":true}','UTF8'),'sha256'),'hex')`;
    expect(session.sql(`select public.join_plan_idempotent_atomic('${plan}','${guest}','Guest',repeat('f',64),
      now(),true,repeat('1',64),${anonymousHash})`)).toBe("joined");
    expect(session.sql(joinSql(guest, "1"))).toBe("replayed");
    expect(session.sql(joinSql(guest, "1"))).toBe("replayed");
    expect(seats()).toBe("1");
    expect(session.sql(`select user_id from public.plan_crew_members where id='${guest}'`)).toBe(user);
  });

  it("refuses to claim an anonymous seat with a different previous capability", () => {
    const anonymousHash = `encode(extensions.digest(convert_to('{"name":"Guest","collaborationAuthorized":true}','UTF8'),'sha256'),'hex')`;
    expect(session.sql(`select public.join_plan_idempotent_atomic('${plan}','${guest}','Guest',repeat('f',64),
      now(),true,repeat('1',64),${anonymousHash})`)).toBe("joined");
    expect(session.sql(joinSql(guest, "1").replace("repeat('f',64)", "repeat('8',64)"))).toBe("conflict");
    expect(session.sql(`select user_id is null from public.plan_crew_members where id='${guest}'`)).toBe("t");
  });

  it("consumes a valid one-use invite for an existing RSVP seat", () => {
    expect(JSON.parse(session.sql(reply())).outcome).toBe("saved");
    session.sql(`insert into public.plan_invites(id,plan_id,created_by_member_id,token_hash,idempotency_key,created_at,expires_at)
      values('70000000-0000-4000-8000-000000000007','${plan}','${host}',
      pubmax_private.plan_invite_storage_hash(repeat('9',64)),'invite',now(),now()+interval '1 hour')`);
    const redeem = `select public.redeem_plan_account_invite_seat_atomic('${plan}',repeat('9',64),'${joined}',
      'Guest',repeat('c',64),now(),repeat('1',64),repeat('2',64),'${user}',repeat('b',64),repeat('f',64))`;
    expect(session.sql(redeem)).toBe("joined");
    expect(session.sql(redeem)).toBe("replayed");
    expect(seats()).toBe("1");
    expect(session.sql(`select redeemed_at is not null from public.plan_invites where plan_id='${plan}'`)).toBe("t");
    expect(session.sql(redeem.replace(/repeat\('1',64\)/, "repeat('3',64)"))).toBe("capability_replayed");
    expect(session.sql(redeem.replace(/repeat\('9',64\)/, "repeat('8',64)").replace(/repeat\('1',64\)/, "repeat('4',64)"))).toBe("not_found");
  });

  it("keeps a one-use invite unused when the account's seat already collaborates", () => {
    expect(session.sql(joinSql(joined, "1"))).toBe("joined");
    session.sql(`insert into public.plan_invites(id,plan_id,created_by_member_id,token_hash,idempotency_key,created_at,expires_at)
      values('70000000-0000-4000-8000-000000000007','${plan}','${host}',
      pubmax_private.plan_invite_storage_hash(repeat('9',64)),'invite',now(),now()+interval '1 hour')`);
    expect(session.sql(`select public.redeem_plan_account_invite_seat_atomic('${plan}',repeat('9',64),'${guest}',
      'Guest',repeat('c',64),now(),repeat('2',64),repeat('3',64),'${user}',repeat('b',64),repeat('f',64))`)).toBe("joined");
    expect(seats()).toBe("1");
    expect(session.sql(`select redeemed_at is null from public.plan_invites where plan_id='${plan}'`)).toBe("t");
  });

  it("claims a previously anonymous one-use invite on a matching retry", () => {
    session.sql(`insert into public.plan_invites(id,plan_id,created_by_member_id,token_hash,idempotency_key,created_at,expires_at)
      values('70000000-0000-4000-8000-000000000007','${plan}','${host}',
      pubmax_private.plan_invite_storage_hash(repeat('9',64)),'invite',now(),now()+interval '1 hour')`);
    const anonymousHash = `encode(extensions.digest(convert_to('{"name":"Guest","inviteHash":"${"9".repeat(64)}"}','UTF8'),'sha256'),'hex')`;
    expect(session.sql(`select public.redeem_plan_invite_idempotent_atomic('${plan}',repeat('9',64),'${guest}',
      'Guest',repeat('f',64),now(),repeat('1',64),${anonymousHash})`)).toBe("joined");
    const retry = `select public.redeem_plan_account_invite_seat_atomic('${plan}',repeat('9',64),'${guest}',
      'Guest',repeat('c',64),now(),repeat('1',64),repeat('2',64),'${user}',repeat('b',64),repeat('f',64))`;
    expect(session.sql(retry)).toBe("replayed");
    expect(session.sql(retry)).toBe("replayed");
    expect(session.sql(`select user_id from public.plan_crew_members where id='${guest}'`)).toBe(user);
    expect(seats()).toBe("1");
  });

  it("links a later RSVP to a seat created by a one-use invite", () => {
    session.sql(`insert into public.plan_invites(id,plan_id,created_by_member_id,token_hash,idempotency_key,created_at,expires_at)
      values('70000000-0000-4000-8000-000000000007','${plan}','${host}',
      pubmax_private.plan_invite_storage_hash(repeat('9',64)),'invite',now(),now()+interval '1 hour')`);
    expect(session.sql(`select public.redeem_plan_account_invite_seat_atomic('${plan}',repeat('9',64),'${joined}',
      'Guest',repeat('c',64),now(),repeat('1',64),repeat('2',64),'${user}',repeat('b',64),repeat('f',64))`)).toBe("joined");
    expect(JSON.parse(session.sql(reply())).outcome).toBe("saved");
    expect(seats()).toBe("1");
    expect(session.sql(`select member_id from public.plan_invite_rsvps where plan_id='${plan}'`)).toBe(joined);
  });

  it("answers the host reply as forbidden under the 0306 rollback and as host once 0306 is back", () => {
    session.sql(`update public.plan_crew_members set user_id='${user}' where id='${host}'`);
    session.applyFile(followupRollback);
    try {
      expect(JSON.parse(session.sql(reply())).outcome).toBe("forbidden");
    } finally {
      session.applyFile(join(migrations, followup));
    }
    expect(JSON.parse(session.sql(reply())).outcome).toBe("host");
    expect(session.sql(`select count(*) from public.plan_invite_rsvps where plan_id='${plan}'`)).toBe("0");
  });

  it("spends a one-use invite on a collaborating seat under the 0306 rollback and keeps it once 0306 is back", () => {
    expect(session.sql(joinSql(joined, "1"))).toBe("joined");
    const redeem = (digit: string, key: string) => {
      session.sql(`insert into public.plan_invites(id,plan_id,created_by_member_id,token_hash,idempotency_key,created_at,expires_at)
        values('70000000-0000-4000-8000-00000000000${digit}','${plan}','${host}',
        pubmax_private.plan_invite_storage_hash(repeat('${digit}',64)),'invite-${digit}',now(),now()+interval '1 hour')`);
      expect(session.sql(`select public.redeem_plan_account_invite_seat_atomic('${plan}',repeat('${digit}',64),'${guest}',
        'Guest',repeat('c',64),now(),repeat('${key}',64),repeat('${key}',64),'${user}',repeat('b',64),repeat('f',64))`)).toBe("joined");
      return session.sql(`select redeemed_at is null from public.plan_invites where id='70000000-0000-4000-8000-00000000000${digit}'`);
    };
    session.applyFile(followupRollback);
    try {
      expect(redeem("9", "2")).toBe("f");
    } finally {
      session.applyFile(join(migrations, followup));
    }
    expect(redeem("8", "3")).toBe("t");
    expect(seats()).toBe("1");
  });

  function openCrew(account: string): string {
    return session.sql(`select public.create_social_crew_atomic('${account}','${plan}',repeat('a',64),'private',
      'crew-${crypto.randomUUID()}',repeat('d',64)) ->> 'code'`);
  }
  const crewOwner = () => session.sql(`select coalesce(social_owner_account_id::text,'none') from public.plans where id='${plan}'`);

  it("refuses a crew write from another account holding the host seat, and serves the seat's own account", () => {
    session.sql(`update public.plan_crew_members set user_id='${user}' where id='${host}'`);
    expect(openCrew(otherAccount)).toBe("not_found");
    expect(crewOwner()).toBe("none");
    expect(openCrew(ownerAccount)).toBe("created");
    expect(crewOwner()).toBe(ownerAccount);
  });

  it("lets any account open an unclaimed host seat, as before", () => {
    expect(openCrew(otherAccount)).toBe("created");
    expect(crewOwner()).toBe(otherAccount);
  });

  it("hands another account's host seat to a crew write under the 0306 rollback", () => {
    session.sql(`update public.plan_crew_members set user_id='${user}' where id='${host}'`);
    session.applyFile(followupRollback);
    try {
      expect(openCrew(otherAccount)).toBe("created");
      expect(crewOwner()).toBe(otherAccount);
    } finally {
      session.applyFile(join(migrations, followup));
    }
  });

  it("restricts the new function and removes it on rollback", () => {
    const signature = "public.join_plan_account_seat_atomic(uuid,uuid,text,text,timestamptz,boolean,text,text,uuid,text,text)";
    expect(session.sql(`select has_function_privilege('anon','${signature}','execute')`)).toBe("f");
    expect(session.sql(`select has_function_privilege('authenticated','${signature}','execute')`)).toBe("f");
    session.applyFile(rollback);
    try {
      expect(session.sql(`select to_regprocedure('${signature}') is null`)).toBe("t");
    } finally {
      for (const name of applied.filter((name) => name === forward || name === followup)) {
        session.applyFile(join(migrations, name));
      }
    }
  });
});
