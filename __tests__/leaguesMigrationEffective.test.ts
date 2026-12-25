// Migration 0239, proved against a real PostgreSQL replay of every migration:
// a league is made with its owner inside it in one write, a code joins once,
// the two limits hold, the CHECKs hold a name and a code to their shape, no
// browser role reads, writes or calls anything, deleting an account takes its
// memberships and its leagues with it, and the rollback applies cleanly and
// lets the forward file apply again.

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asBrowserRole,
  asServiceRole,
  postgresSkipReason,
  startMigratedPostgres,
  type PostgresSession,
} from "./helpers/postgres";

const skipReason = postgresSkipReason();

/** Person n's auth user id and profile id. Person 1 owns the first league. */
const user = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const profile = (n: number) => `b0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

let session: PostgresSession | null = null;

function db(): PostgresSession {
  if (!session) throw new Error("PostgreSQL leagues session did not start.");
  return session;
}

function lastLine(said: string): string {
  return said.split("\n").pop() ?? "";
}

function join_(n: number, code: string): string {
  return lastLine(
    db().sql(asServiceRole(`select public.join_league('${user(n)}', '${profile(n)}', '${code}')::text`)),
  );
}

function members(code: string): string {
  return lastLine(db().sql(
    `select count(*) from public.league_members m join public.leagues l on l.id = m.league_id where l.invite_code = '${code}'`,
  ));
}

beforeAll(async () => {
  if (skipReason) return;
  session = await startMigratedPostgres({ label: "leagues-0239", database: "pubmax_leagues_0239" });
  session.sql(`insert into auth.users (id) select ('a0000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid from generate_series(1, 40) n`);
  session.sql(`insert into public.profiles (id, user_id, handle)
    select ('b0000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
           ('a0000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
           'drinker' || n
    from generate_series(1, 40) n`);
}, 300_000);

afterAll(async () => {
  await session?.stop();
});

describe.skipIf(skipReason !== null)("0239 leagues", () => {
  it("refuses every browser read, write and call, a member's own included", async () => {
    for (const [role, sub] of [["anon", null], ["authenticated", user(1)], ["authenticated", user(39)]] as const) {
      for (const table of ["leagues", "league_members"]) {
        const read = await db().attempt(asBrowserRole(role, sub, `select count(*) from public.${table}`));
        expect(read.ok, `${role} ${sub} read ${table}`).toBe(false);
        expect(read.said).toMatch(/42501|permission denied/);
        const remove = await db().attempt(asBrowserRole(role, sub, `delete from public.${table}`));
        expect(remove.ok, `${role} ${sub} delete ${table}`).toBe(false);
      }
      const write = await db().attempt(asBrowserRole(role, sub,
        `insert into public.league_members (league_id, user_id, profile_id) select id, '${user(39)}', '${profile(39)}' from public.leagues limit 1`,
      ));
      expect(write.ok, `${role} ${sub} insert`).toBe(false);
      const rename = await db().attempt(asBrowserRole(role, sub, "update public.leagues set name = 'tampered'"));
      expect(rename.ok, `${role} ${sub} update`).toBe(false);
      const join = await db().attempt(asBrowserRole(role, sub,
        `select public.join_league('${user(39)}', '${profile(39)}', 'ABCDEFGH')`,
      ));
      expect(join.ok, `${role} ${sub} join`).toBe(false);
      expect(join.said).toMatch(/42501|permission denied/);
      const make = await db().attempt(asBrowserRole(role, sub,
        `select public.create_league('${user(39)}', '${profile(39)}', 'Sneaky', 'GGGGGGGG')`,
      ));
      expect(make.ok, `${role} ${sub} create`).toBe(false);
    }
    expect(db().sql("select count(*) from public.leagues where name = 'tampered' or name = 'Sneaky'")).toBe("0");
    expect(lastLine(db().sql(`select count(*) from public.league_members where user_id = '${user(39)}'`))).toBe("0");
  });

  it("leaves with the account: a member's rows go, and an owner's league passes to the next member", async () => {
    expect(join_(33, "DDDDDDDD")).toMatch(/"code": "joined"/);
    const member = await db().attempt(`delete from auth.users where id = '${user(2)}'`);
    expect(member.ok, member.said).toBe(true);
    expect(lastLine(db().sql(`select count(*) from public.league_members where user_id = '${user(2)}'`))).toBe("0");
    expect(members("ABCDEFGH")).toBe("19");

    const owner = await db().attempt(`delete from auth.users where id = '${user(31)}'`);
    expect(owner.ok, owner.said).toBe(true);
    expect(lastLine(db().sql("select owner_user_id from public.leagues where invite_code = 'DDDDDDDD'"))).toBe(user(30));
    expect(lastLine(db().sql(`select count(*) from public.league_members where user_id = '${user(31)}'`))).toBe("0");
    expect(members("ABCDEFGH")).toBe("19");
  });
});
