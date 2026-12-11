import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asServiceRole, postgresSkipReason, startPostgres, type PostgresSession } from "./helpers/postgres";

const directory = join(process.cwd(), "supabase/migrations");
const filename = "20261210010000_0313_mutual_add_invites.sql";
const id = (n: number) => `03130000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const hash = (n: number) => n.toString(16).padStart(64, "0");
const rpc = (user: number, action: string, token: number, owner = 0) =>
  `select public.write_add_link_invite('${id(user)}','proofinvite${owner}','${action}','${hash(token)}')`;

describe.skipIf(postgresSkipReason())("0313 mutual invite transactions and rollback", () => {
  let pg: PostgresSession;
  const service = (sql: string) => pg.sql(asServiceRole(sql));
  beforeAll(async () => {
    // This proof starts 26 psql clients together to exercise the 25-accept cap.
    pg = await startPostgres({ label: "add-link-invites-0313", maxConnections: 32 });
    pg.applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
    for (const file of readdirSync(directory).filter((name) => name.endsWith(".sql") && name < filename).sort()) {
      pg.applyFile(join(directory, file));
    }
  }, 180_000);
  afterAll(async () => pg?.stop());

  it("has no mutual capability before migration, then enables a private owner's atomic invite", () => {
    expect(pg.sql("select to_regclass('public.add_link_invites') is null")).toBe("t");
    expect(() => service(rpc(0, "create", 1))).toThrow();
    pg.applyFile(join(directory, filename));
    for (let n = 0; n < 32; n++) {
      pg.sql(`insert into auth.users(id) values('${id(n)}');
        insert into public.profiles(id,user_id,handle,visibility) values('${id(n)}','${id(n)}','proofinvite${n}','private');`);
    }
    expect(service(rpc(0, "create", 1))).toBe("ok");
    expect(service(rpc(0, "accept", 1))).toBe("fallback");
    expect(pg.sql("select count(*) from public.follows where follower_id=followee_id")).toBe("0");
    expect(service(rpc(1, "accept", 1))).toBe("accepted");
    expect(pg.sql(`select public.social_relationship_between_profiles('${id(0)}','${id(1)}')`)).toBe("mutual");
    expect(service(rpc(1, "accept", 1))).toBe("already");
    expect(pg.sql(`select accepts from public.add_link_invites where token_hash='${hash(1)}'`)).toBe("1");
    pg.sql(`delete from public.follows where follower_id='${id(0)}' and followee_id='${id(1)}'`);
    expect(service(rpc(1, "accept", 1))).toBe("already");
    expect(pg.sql(`select count(*) from public.follows where follower_id='${id(0)}' and followee_id='${id(1)}'`)).toBe("0");
  });

  it("bounds concurrent accepts and records each recipient only once", async () => {
    service(rpc(0, "create", 2));
    const results = await pg.concurrentResults(Array.from({ length: 26 }, (_, n) => asServiceRole(rpc(n + 2, "accept", 2))));
    expect(results.filter((result) => result === "accepted")).toHaveLength(25);
    expect(results.filter((result) => result === "fallback")).toHaveLength(1);
    expect(pg.sql(`select accepts from public.add_link_invites where token_hash='${hash(2)}'`)).toBe("25");
    expect(pg.sql(`select count(*) from public.add_link_accepts where token_hash='${hash(2)}'`)).toBe("25");
    service(rpc(0, "create", 3));
    expect(await pg.concurrentResults([asServiceRole(rpc(1, "accept", 3)), asServiceRole(rpc(1, "accept", 3))])).toEqual(expect.arrayContaining(["accepted", "already"]));
    expect(pg.sql(`select accepts from public.add_link_invites where token_hash='${hash(3)}'`)).toBe("1");
  });

  it("rolls back both edges, the receipt and count if the reverse insert fails", () => {
    service(rpc(0, "create", 4));
    pg.sql(`create function public.proof_reject_reverse_follow() returns trigger language plpgsql as $$
      begin if new.follower_id='${id(0)}' and new.followee_id='${id(30)}' then raise exception 'proof rejects reverse edge'; end if; return new; end $$;
      create trigger proof_reject_reverse before insert on public.follows for each row execute function public.proof_reject_reverse_follow();`);
    try {
      expect(() => service(rpc(30, "accept", 4))).toThrow(/proof rejects reverse edge/);
      expect(pg.sql(`select count(*) from public.follows where follower_id='${id(30)}' or followee_id='${id(30)}'`)).toBe("0");
      expect(pg.sql(`select accepts from public.add_link_invites where token_hash='${hash(4)}'`)).toBe("0");
      expect(pg.sql(`select count(*) from public.add_link_accepts where token_hash='${hash(4)}'`)).toBe("0");
    } finally {
      pg.sql("drop trigger proof_reject_reverse on public.follows; drop function public.proof_reject_reverse_follow()");
    }
  });

  it("refuses expired and revoked tokens and revokes all owned tokens without knowing a hash", () => {
    service(rpc(0, "create", 5));
    pg.sql(`update public.add_link_invites set expires_at=now() where token_hash='${hash(5)}'`);
    expect(service(rpc(30, "accept", 5))).toBe("fallback");
    service(rpc(0, "create", 6));
    service(rpc(0, "create", 7));
    expect(service(rpc(1, "revoke_all", 0))).toBe("unavailable");
    expect(service(`select public.write_add_link_invite('${id(0)}','proofinvite0','revoke_all',null)`)).toBe("ok");
    for (const token of [6, 7]) expect(service(rpc(30, "accept", token))).toBe("fallback");
    expect(service(`select public.write_add_link_invite('${id(0)}','proofinvite0','revoke_all',null)`)).toBe("ok");
  });

  it("serializes accept against revocation and block insertion, with and without social accounts", async () => {
    for (const accountsExist of [false, true]) {
      if (accountsExist) pg.sql(`insert into public.private_social_accounts(id,clerk_user_id,supabase_user_id,profile_id)
        values('${id(0)}','invite-proof-owner','${id(0)}','${id(0)}'),('${id(30)}','invite-proof-recipient','${id(30)}','${id(30)}')`);
      const token = accountsExist ? 9 : 8;
      service(rpc(0, "create", token));
      await pg.concurrentResults([asServiceRole(rpc(30, "accept", token)), asServiceRole(rpc(0, "revoke_all", 0))]);
      expect(pg.sql(`select revoked from public.add_link_invites where token_hash='${hash(token)}'`)).toBe("t");
      const count = Number(pg.sql(`select count(*) from public.follows where follower_id='${id(30)}' or followee_id='${id(30)}'`));
      expect([0, 2]).toContain(count);
      pg.sql(`delete from public.follows where follower_id='${id(30)}' or followee_id='${id(30)}'`);
      service(rpc(0, "create", token + 10));
      await pg.concurrentResults([asServiceRole(rpc(30, "accept", token + 10)), asServiceRole(`select public.set_social_block('${id(0)}','${id(30)}',true)`)]);
      expect(pg.sql(`select public.social_relationship_between_profiles('${id(0)}','${id(30)}')`)).toBe("blocked");
      expect(service(rpc(30, "accept", token + 10))).toBe("unavailable");
      pg.sql(`delete from public.social_blocks where blocker_profile_id='${id(0)}' and blocked_profile_id='${id(30)}';
        delete from public.follows where follower_id='${id(30)}' or followee_id='${id(30)}'`);
    }
  });

  it("removes recipient receipts and owned tokens and edges on account deletion", () => {
    service(rpc(28, "create", 20, 28));
    expect(service(rpc(29, "accept", 20, 28))).toBe("accepted");
    pg.sql(`delete from auth.users where id='${id(29)}'`);
    expect(pg.sql(`select count(*) from public.add_link_accepts where user_id='${id(29)}'`)).toBe("0");
    pg.sql(`delete from auth.users where id='${id(28)}'`);
    expect(pg.sql(`select count(*) from public.add_link_invites where owner_user_id='${id(28)}'`)).toBe("0");
    expect(pg.sql(`select count(*) from public.deleted_account_records where account_user_id in ('${id(28)}','${id(29)}') and source_table in ('add_link_invites','add_link_accepts') and row_data ? 'token_hash'`)).toBe("0");
    expect(pg.sql(`select count(*) from public.follows where follower_id='${id(28)}' or followee_id='${id(28)}'`)).toBe("0");
  });

  it("rolls back all invite objects and grants while preserving existing follows, then reapplies", () => {
    const follows = pg.sql("select count(*) from public.follows");
    pg.applyFile(join(directory, "rollback", filename));
    expect(pg.sql("select to_regclass('public.add_link_invites') is null and to_regclass('public.add_link_accepts') is null")).toBe("t");
    expect(pg.sql("select to_regprocedure('public.write_add_link_invite(uuid,text,text,text)') is null and to_regprocedure('public._lock_add_link_pair(uuid,uuid)') is null and to_regprocedure('public._lock_add_link_block()') is null")).toBe("t");
    expect(pg.sql("select count(*) from pg_trigger where tgname='zz_add_link_block_lock'")).toBe("0");
    expect(pg.sql("select count(*) from public.follows")).toBe(follows);
    pg.applyFile(join(directory, filename));
    expect(pg.sql("select bool_and(relrowsecurity) from pg_class where oid in ('public.add_link_invites'::regclass,'public.add_link_accepts'::regclass)")).toBe("t");
  });
});
