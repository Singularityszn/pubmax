import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { postgresPoll } from "./helpers/postgresPoll";
import { asServiceRole } from "./helpers/postgres";
import { moderatorDuringInterruption, type StaffInterruption } from "./helpers/crewModeratorAuthorityHarness";
import {
  type Person, MIGRATOR, STAFF_ROLE, DIGEST, blockCall, bootCrewAdmissionDatabase, call, crewWith, db,
  deleteAccount, hold, key, memberId, outcome, person, rpc, stopCrewAdmissionDatabase,
  state, suspendCall, waitsOnAnyLock,
} from "./helpers/crewAdmissionHarness";

const migration = "20261118110000_0250_crew_see_again.sql";
const migrations = join(process.cwd(), "supabase/migrations");
function apply(file: string, discarded?: string) {
  const acknowledgement = discarded === undefined ? [] : ["-c", `select set_config('pubmax.see_again_discarded','${discarded}',false)`];
  execFileSync(db().psql, [...db().databaseArgs, "-X", "-q", "-c", `set role ${MIGRATOR}`, ...acknowledgement, "-f", join(migrations, file)], { stdio: "pipe" });
}
beforeAll(async () => {
  await bootCrewAdmissionDatabase("crew-see-again-0250", "after");
  apply("20261117150000_0247_crew_host_attendance.sql");
  apply("20261117160000_0248_crew_block_cases.sql");
  apply("20261118100000_0249_crew_occurrence_cancellation.sql");
  if (existsSync(join(migrations, migration))) apply(migration);
}, 600_000);
afterAll(stopCrewAdmissionDatabase);

const neutral = { ok: true };
const chooseCall = (a: Person, crew: string, b: Person, context = "friendship", action = "choose", consent = true) =>
  `write_social_crew_see_again('${a.account}','${a.profile}','${crew}','${memberId(crew, b)}','${context}','${action}',${consent})`;
const choose = (a: Person, crew: string, b: Person, context?: string, action?: string, consent?: boolean) =>
  call(chooseCall(a, crew, b, context, action, consent));
const readCall = (a: Person, crew: string) => `read_social_crew_see_again('${a.account}','${a.profile}','${crew}')`;
type View = { open: boolean; closesAt: string; items: { memberId: string; handle: string; choice: string; mutual: boolean }[] };
const read = (a: Person, crew: string): View | null => JSON.parse(db().sql(asServiceRole(rpc(readCall(a, crew)))) || "null");
const item = (a: Person, crew: string, b: Person) => read(a, crew)?.items.find(x => x.memberId === memberId(crew, b));
const starts = (crew: string, interval: string) => db().sql(`update public.plans set start_time=now()+interval '${interval}' where id=(select plan_id from public.social_crews where id='${crew}')`);
function adult() {
  const p = person();
  db().sql(`insert into public.adult_self_assertions(user_id) values ('${p.user}')`);
  return p;
}
function night(guests?: Person[]) {
  const host = adult(), participants = guests ?? [adult(), adult()];
  const a = participants[0]!, b = participants[1]!;
  const crew = crewWith(host, participants);
  starts(crew, "-1 hour");
  for (const p of participants) expect(call(`attest_social_crew_attendance_atomic('${host.account}','${crew}','${memberId(crew, p)}','attended',0,'${key()}','${DIGEST}')`)).toMatchObject({ ok: true });
  starts(crew, "-13 hours");
  return { host, a, b, crew };
}
const matched = () => {
  const n = night();
  expect(choose(n.a, n.crew, n.b)).toEqual(neutral);
  expect(choose(n.b, n.crew, n.a)).toEqual(neutral);
  expect(item(n.a, n.crew, n.b)?.mutual).toBe(true);
  return n;
};
const rows = (crew: string) => db().sql(`select count(*) from public.social_crew_see_again_pairs where crew_id='${crew}'`);
const correctCall = (crew: string, p: Person) => `correct_social_crew_attendance_admin('${STAFF_ROLE}','${crew}','${memberId(crew, p)}','absent',1,'Attendance was incorrect')`;
const removeCall = (host: Person, crew: string, p: Person) => `remove_social_crew_member_atomic('${host.account}','${crew}','${memberId(crew, p)}','${key()}','${DIGEST}')`;
async function serial(first: string, second: string, label: string, firstRole: "service_role" | "postgres" = "service_role") {
  const held = await hold(first, firstRole);
  const pending = outcome(label, second, "postgres");
  try { await postgresPoll(() => waitsOnAnyLock(label)).toBe("t"); }
  finally { try { await held.finish(); } finally { await pending; } }
  const result = await pending;
  expect(result.ok, result.said).toBe(true);
  return result.said;
}

describe("0250 private event-bound friendship reconnection", () => {
  it.each<StaffInterruption>(["crew-wait", "revocation-commits", "revocation-rolls-back"])(
    "checks the redefined case moderator after %s", async (interruption) => {
      const host = person(), a = person(), b = person(), moderator = person();
      const crew = crewWith(host, [a, b]), staff = randomUUID();
      db().sql(`insert into public.private_social_staff_roles(id,profile_id,display_name,role)
        values ('${staff}','${moderator.profile}','Independent moderator','moderator')`);
      call(blockCall(a, b));
      const caseId = db().sql(`select id from public.social_crew_block_cases where crew_id='${crew}'`);
      const command = `decide_social_crew_block_case_admin('${staff}','${caseId}',array['${memberId(crew, a)}']::uuid[],
        'removed','${memberId(crew, b)}','Review the current case')`;
      const answer = await moderatorDuringInterruption(crew, staff, command, interruption);
      expect(answer.ok).toBe(interruption === "revocation-rolls-back");
      expect(state(crew, b)).toBe(answer.ok ? "removed" : "active");
      if (!answer.ok) expect(answer.said).toContain("staff required");
    },
  );

  it("keeps a single choice private and reveals a same-context mutual only on each participant's read", () => {
    const { host, a, b, crew } = night();
    expect(choose(a, crew, b)).toEqual(neutral);
    expect(item(b, crew, a)).toMatchObject({ choice: "none", mutual: false });
    expect(read(host, crew)).toBeNull();
    expect(read(adult(), crew)).toBeNull();
    expect(choose(b, crew, a)).toEqual(neutral);
    expect(item(a, crew, b)).toMatchObject({ choice: "chosen", mutual: true });
    expect(item(b, crew, a)).toMatchObject({ choice: "chosen", mutual: true });
    expect(choose(a, crew, b)).toEqual(neutral);
    expect(rows(crew)).toBe("1");
    expect(db().sql(`select count(*) from public.social_crew_see_again_choices where crew_id='${crew}'`)).toBe("2");
    expect(db().sql(`select count(*) from public.follows where follower_id in ('${a.profile}','${b.profile}')`)).toBe("0");
  });

  it("requires explicit consent, refuses dating and keeps context mismatches neutral", () => {
    const { a, b, crew } = night();
    expect(choose(a, crew, b, "friendship", "choose", false)).toEqual(neutral);
    expect(choose(a, crew, b, "dating")).toEqual(neutral);
    expect(rows(crew)).toBe("0");
    choose(a, crew, b);
    choose(b, crew, a, "dating");
    expect(item(a, crew, b)?.mutual).toBe(false);
    expect(item(b, crew, a)?.choice).toBe("none");
  });

  it("never combines choices from different occurrences", () => {
    const a = adult(), b = adult(), first = night([a, b]), second = night([a, b]);
    choose(a, first.crew, b); choose(b, second.crew, a);
    expect(item(a, first.crew, b)?.mutual).toBe(false);
    expect(item(b, second.crew, a)?.mutual).toBe(false);
  });

  it("checks both adults in SQL, and stored minor DOB beats an assertion", () => {
    const { a, b, crew } = night();
    db().sql(`delete from public.adult_self_assertions where user_id='${b.user}'`);
    expect(read(b, crew)).toBeNull();
    expect(read(a, crew)?.items).toEqual([]);
    choose(a, crew, b);
    expect(rows(crew)).toBe("0");
    db().sql(`insert into public.adult_self_assertions(user_id) values ('${b.user}');
      insert into public.private_account_identities(user_id,full_name,date_of_birth) values ('${b.user}','Private name',current_date-interval '16 years')`);
    expect(read(b, crew)).toBeNull();
    expect(read(a, crew)?.items).toEqual([]);
    choose(b, crew, a);
    expect(rows(crew)).toBe("0");
    db().sql(`update public.private_account_identities set date_of_birth=current_date-interval '25 years' where user_id='${b.user}'`);
    choose(a, crew, b);
    expect(item(a, crew, b)?.choice).toBe("chosen");
  });

  it("withdrawal before the second pick is terminal and exposes no hint to the other participant", () => {
    const { a, b, crew } = night();
    choose(a, crew, b);
    choose(a, crew, b, "friendship", "withdraw");
    choose(b, crew, a);
    choose(a, crew, b);
    expect(item(a, crew, b)).toMatchObject({ choice: "withdrawn", mutual: false });
    expect(item(b, crew, a)).toMatchObject({ choice: "chosen", mutual: false });
    choose(b, crew, a, "friendship", "withdraw");
    expect(item(b, crew, a)).toMatchObject({ choice: "withdrawn", mutual: false });
  });

  it.each(["block", "suspension", "correction", "removal", "account-delete", "crew-delete"])("denies reveal after %s commits first", async kind => {
    const { host, a, b, crew } = matched();
    const invalidation = kind === "block" ? rpc(blockCall(a, b)) : kind === "suspension" ? rpc(suspendCall(b))
      : kind === "correction" ? rpc(correctCall(crew, b)) : kind === "removal" ? rpc(removeCall(host, crew, b))
      : kind === "account-delete" ? deleteAccount(b) : `delete from public.social_crews where id='${crew}'`;
    const said = await serial(invalidation, rpc(readCall(a, crew)), `w6-${kind}`, kind.endsWith("delete") ? "postgres" : "service_role");
    const view = JSON.parse(said || "null") as View | null;
    expect(view?.items.some(x => x.mutual) ?? false).toBe(false);
    if (kind === "block") {
      call(`set_social_block('${a.profile}','${b.profile}',false)`);
      choose(a, crew, b); choose(b, crew, a);
      expect(item(a, crew, b)?.mutual).toBe(false);
    }
    if (kind === "account-delete" || kind === "crew-delete") expect(rows(crew)).toBe("0");
  });

  it("invalidates pairs across different crews without acquiring a second lower account lock", async () => {
    const a = adult(), b = adult();
    const first = night([a, b]), second = night([a, b]);
    for (const n of [first, second]) { choose(a, n.crew, b); choose(b, n.crew, a); }
    await serial(rpc(suspendCall(b)), rpc(readCall(a, second.crew)), "w6-cross-crew");
    for (const n of [first, second]) expect(read(a, n.crew)?.items.some(x => x.mutual) ?? false).toBe(false);
  });

  it("exports only the owner's directional record, without the other choice or private outcome", () => {
    const { a, b, crew } = matched();
    const records = call(`export_social_crew_see_again('${a.user}',100)`);
    expect(records).toEqual([expect.objectContaining({ crewId: crew, context: "friendship", choice: "chosen" })]);
    expect(JSON.stringify(records)).not.toContain(b.user);
    expect(JSON.stringify(records)).not.toContain('"mutual"');
    expect(JSON.stringify(records)).not.toContain('"expiresAt"');
    expect(JSON.stringify(records)).not.toContain('"date_of_birth"');
  });

  it("expires unmatched and matched records immediately and deletes them in bounded batches", async () => {
    const n = matched();
    const remaining = Number(db().sql(`select extract(epoch from expires_at-formed_at) from public.social_crew_see_again_pairs where crew_id='${n.crew}'`));
    expect(remaining).toBeGreaterThan(0);
    expect(remaining).toBeLessThanOrEqual(30 * 86400);
    db().sql(`update public.social_crew_see_again_pairs set choice_expires_at=statement_timestamp()-interval '1 second',expires_at=statement_timestamp()-interval '1 second' where crew_id='${n.crew}'`);
    expect(read(n.a, n.crew)?.items.some(x => x.mutual) ?? false).toBe(false);
    expect(choose(n.a, n.crew, n.b)).toEqual(neutral);
    expect(call("purge_expired_social_crew_see_again(1000)")).toMatchObject({ ok: true, deleted: 3 });
    expect(rows(n.crew)).toBe("0");
    const u = night(); choose(u.a, u.crew, u.b);
    db().sql(`update public.social_crew_see_again_pairs set choice_expires_at=statement_timestamp()-interval '1 second',expires_at=statement_timestamp()-interval '1 second' where crew_id='${u.crew}'`);
    await serial(rpc("purge_expired_social_crew_see_again(1000)"), rpc(chooseCall(u.b, u.crew, u.a)), "w6-expiry");
    expect(item(u.a, u.crew, u.b)?.mutual).toBe(false);
  });

  it("denies table and RPC access to browser roles and provides no moderator choice reader", () => {
    for (const role of ["anon", "authenticated"]) {
      for (const table of ["social_crew_see_again_pairs", "social_crew_see_again_choices"]) {
        expect(db().sql(`select has_table_privilege('${role}','public.${table}','select')`)).toBe("f");
      }
      expect(db().sql(`select has_function_privilege('${role}','public.read_social_crew_see_again(uuid,uuid,uuid)','execute')`)).toBe("f");
    }
  });

  it("revised retention: all own choices have identical export presence before and after a hidden mutual", () => {
    const { a, b, crew } = night();
    choose(a, crew, b);
    const before = call(`export_social_crew_see_again('${a.user}',100)`);
    choose(b, crew, a);
    expect(call(`export_social_crew_see_again('${a.user}',100)`)).toEqual(before);
    choose(b, crew, a, "friendship", "withdraw");
    expect(call(`export_social_crew_see_again('${a.user}',100)`)).toEqual(before);
    const ownExpiry = db().sql(`select coalesce(to_jsonb(choice)->>'expires_at',pair.expires_at::text)
      from public.social_crew_see_again_choices choice join public.social_crew_see_again_pairs pair on pair.id=choice.pair_id
      where choice.crew_id='${crew}' and choice.picker_account_id='${a.account}'`);
    expect(Date.parse(ownExpiry)).toBe(Date.parse(read(a, crew)!.closesAt));
  });

  it("revised retention: expiry removes both directions while retaining only a visible connection", () => {
    const { a, b, crew } = matched();
    starts(crew, "-85 hours");
    db().sql(`update public.social_crew_see_again_pairs set choice_expires_at=now()-interval '1 hour',
      formed_at=now()-interval '2 days',expires_at=now()+interval '26 days' where crew_id='${crew}';
      update public.social_crew_see_again_choices set expires_at=now()-interval '1 hour',chosen_at=now()-interval '49 hours' where crew_id='${crew}'`);
    expect(call(`export_social_crew_see_again('${a.user}',100)`)).toEqual([]);
    expect(call(`export_social_crew_see_again('${b.user}',100)`)).toEqual([]);
    expect(item(a, crew, b)).toMatchObject({ choice: "none", mutual: true });
    call("purge_expired_social_crew_see_again(1000)");
    expect(db().sql(`select count(*) from public.social_crew_see_again_choices where crew_id='${crew}'`)).toBe("0");
    expect(rows(crew)).toBe("1");
    expect(item(a, crew, b)?.mutual).toBe(true);
    choose(b, crew, a, "friendship", "withdraw");
    expect(rows(crew)).toBe("0");
    expect(read(a, crew)).toBeNull();
    expect(call(`export_social_crew_see_again('${a.user}',100)`)).toEqual([]);
  });

  it.each(["unmatched", "withdrawn", "dismissed"])("revised retention: %s has no export or outcome after close while cleanup lags", state => {
    const { a, b, crew } = night();
    choose(a, crew, b);
    if (state === "dismissed") choose(b, crew, a);
    if (state !== "unmatched") choose(b, crew, a, "friendship", "withdraw");
    starts(crew, "-85 hours");
    db().sql(`update public.social_crew_see_again_pairs set choice_expires_at=now()-interval '1 hour',expires_at=now()-interval '1 hour' where crew_id='${crew}';
      update public.social_crew_see_again_choices set expires_at=now()-interval '1 hour' where crew_id='${crew}'`);
    expect(call(`export_social_crew_see_again('${a.user}',100)`)).toEqual([]);
    expect(call(`export_social_crew_see_again('${b.user}',100)`)).toEqual([]);
    expect(read(a, crew)).toBeNull();
    expect(choose(a, crew, b)).toEqual(neutral);
    call("purge_expired_social_crew_see_again(1000)");
    expect(rows(crew)).toBe("0");
  });

  it.each(["host-block", "host-suspension", "host-delete", "cancellation"])("revokes retained connections on %s in both reveal transaction orders", async kind => {
    for (const order of ["reveal-first", "invalidation-first"]) {
      const { host, a, b, crew } = matched();
      const invalidation = kind === "host-block" ? rpc(blockCall(host, a))
        : kind === "host-suspension" ? rpc(suspendCall(host)) : kind === "host-delete" ? deleteAccount(host)
        : `update public.plans set status='abandoned' where id=(select plan_id from public.social_crews where id='${crew}')`;
      await serial(order === "reveal-first" ? rpc(readCall(a, crew)) : invalidation,
        order === "reveal-first" ? invalidation : rpc(readCall(a, crew)), `w6-${kind}-${order}`,
        order === "invalidation-first" && ["host-delete", "cancellation"].includes(kind) ? "postgres" : "service_role");
      expect(read(a, crew)).toBeNull();
      expect(item(b, crew, a)).toBeUndefined();
      expect(db().sql(`select count(*) from public.social_crew_see_again_pairs where crew_id='${crew}' and state='mutual'`)).toBe("0");
    }
  });

  it("never revives a connection when the host unblocks the participant", () => {
    const { host, a, b, crew } = matched();
    call(blockCall(host, a));
    db().sql(`delete from public.social_blocks where blocker_profile_id='${host.profile}' and blocked_profile_id='${a.profile}'`);
    expect(item(a, crew, b)?.mutual).toBe(false);
    expect(db().sql(`select formed_at is null and expires_at=choice_expires_at from public.social_crew_see_again_pairs where crew_id='${crew}'`)).toBe("t");
  });

  it("exports only currently visible connections, independently of short directional retention", () => {
    const { host, a, b, crew } = matched();
    const connections = () => call(`export_visible_crew_see_again('${a.user}',100)`);
    expect(connections()).toEqual([{ crewId: crew, memberId: memberId(crew, b), context: "friendship" }]);
    starts(crew, "-85 hours");
    db().sql(`update public.social_crew_see_again_pairs set choice_expires_at=now()-interval '1 hour',
      formed_at=now()-interval '2 days',expires_at=now()+interval '26 days' where crew_id='${crew}';
      update public.social_crew_see_again_choices set expires_at=now()-interval '1 hour' where crew_id='${crew}'`);
    expect(call(`export_social_crew_see_again('${a.user}',100)`)).toEqual([]);
    expect(connections()).toHaveLength(1);
    choose(b, crew, a, "friendship", "withdraw");
    expect(connections()).toEqual([]);
    expect(call(`export_visible_crew_see_again('${host.user}',100)`)).toEqual([]);
  });

  it("rechecks safety before a visible connection can enter an export", async () => {
    const { a, b } = matched();
    await serial(rpc(blockCall(a, b)),rpc(`export_visible_crew_see_again('${a.user}',100)`),"w6-block-vs-visible-export");
    expect(call(`export_visible_crew_see_again('${a.user}',100)`)).toEqual([]);
  });
});
