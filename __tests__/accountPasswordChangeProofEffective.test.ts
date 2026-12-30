import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asBrowserRole,
  asServiceRole,
  postgresSkipReason,
  startMigratedPostgres,
  type PostgresSession,
} from "./helpers/postgres";

const skipReason = postgresSkipReason();
const MIGRATION = join(
  process.cwd(),
  "supabase/migrations/20261227003000_0330_account_password_change_proof.sql",
);
const ROLLBACK = join(
  process.cwd(),
  "supabase/migrations/rollback/20261227003000_0330_account_password_change_proof_rollback.sql",
);

const OWNER = "a0000000-0000-4000-8000-000000000001";
const OTHER = "b0000000-0000-4000-8000-000000000002";
const SESSION = "a7000000-0000-4000-8000-000000000001";
const OTHER_SESSION = "b7000000-0000-4000-8000-000000000002";
const MUTATION = "aa000000-0000-4000-8000-000000000001";
const HASH = "$2a$10$chosenchosenchosenchosenuJ0r9Yq7a2l1oYb3hQ0tq6Qm3cZbQx1e";

let session: PostgresSession | null = null;

function db(): PostgresSession {
  if (!session) throw new Error("PostgreSQL password proof session did not start.");
  return session;
}

function authority(
  userId = OWNER,
  sessionId = SESSION,
  mutationId = MUTATION,
): string {
  return db().sql(asServiceRole(`
    select public.authorize_account_password_change(
      '${userId}', '${sessionId}', 'account', '${mutationId}'
    )::text
  `));
}

function change(userId: string, marker: string, hash = HASH): string {
  return `
    update auth.users
    set encrypted_password = '${hash}',
        raw_user_meta_data = raw_user_meta_data ||
          jsonb_build_object('pubmax_password_change', '${marker}'::jsonb)
    where id = '${userId}'
  `;
}

beforeAll(async () => {
  if (skipReason) return;
  session = await startMigratedPostgres({
    label: "password-change-proof",
    database: "pubmax_password_change_proof",
  });
  db().sql(`
    insert into auth.users (id, encrypted_password) values
      ('${OWNER}', 'old-owner-hash'),
      ('${OTHER}', 'old-other-hash');
    insert into auth.sessions (id, user_id) values
      ('${SESSION}', '${OWNER}'),
      ('${OTHER_SESSION}', '${OTHER}');
  `);
}, 180_000);

afterAll(async () => {
  await session?.stop();
});

describe.skipIf(skipReason !== null)("account password change proof", () => {
  it("refuses a direct password update carrying only an authenticated session", async () => {
    const answer = await db().attempt(`
      update auth.users set encrypted_password = 'attacker-hash'
      where id = '${OWNER}'
    `);

    expect(answer.ok).toBe(false);
    expect(answer.said).toMatch(/Password change requires fresh proof/);
    expect(db().sql(`select encrypted_password from auth.users where id = '${OWNER}'`))
      .toBe("old-owner-hash");
  });

  it("consumes a proof when GoTrue writes the password and metadata separately in one transaction", () => {
    const marker = authority();

    db().sql(`
      begin;
      update auth.users set encrypted_password = '${HASH}' where id = '${OWNER}';
      update auth.users
      set raw_user_meta_data = raw_user_meta_data ||
        jsonb_build_object('pubmax_password_change', '${marker}'::jsonb)
      where id = '${OWNER}';
      commit;
    `);

    expect(db().sql(`select encrypted_password from auth.users where id = '${OWNER}'`))
      .toBe(HASH);
    expect(db().sql(`
      select raw_app_meta_data ? 'pubmax_password_change'
        or raw_user_meta_data ? 'pubmax_password_change'
      from auth.users where id = '${OWNER}'
    `)).toBe("f");
    expect(db().sql(`
      select count(*) from pubmax_private.account_password_change_proofs
      where user_id = '${OWNER}'
    `)).toBe("0");
  });

  it("refuses proof replay and use by another account", async () => {
    const replayed = authority(OWNER, SESSION, "aa000000-0000-4000-8000-000000000002");
    db().sql(change(OWNER, replayed, `${HASH}2`));

    const replay = await db().attempt(change(OWNER, replayed, `${HASH}3`));
    const crossed = await db().attempt(change(OTHER, replayed, `${HASH}4`));

    expect(replay.ok).toBe(false);
    expect(crossed.ok).toBe(false);
    expect(db().sql(`select encrypted_password from auth.users where id = '${OTHER}'`))
      .toBe("old-other-hash");
  });

  // GoTrue's RemoveUnconfirmedIdentities clears the password in the same
  // transaction that adds a Google, Apple or Microsoft identity.
  it.each([
    ["a new account", "d0000000-0000-4000-8000-000000000001", ""],
    ["an account that never confirmed its email", "d0000000-0000-4000-8000-000000000002", "unconfirmed-hash"],
  ])("lets a provider sign-up clear the password of %s", async (_who, id, stored) => {
    const signUp = await db().attempt(`
      begin;
      insert into auth.users (id, encrypted_password) values ('${id}', '${stored}');
      update auth.users set encrypted_password = null where id = '${id}';
      commit;
    `);

    expect(signUp).toMatchObject({ ok: true });
    expect(db().sql(`select encrypted_password is null from auth.users where id = '${id}'`)).toBe("t");

    const direct = await db().attempt(`
      update auth.users set encrypted_password = 'attacker-hash' where id = '${id}'
    `);
    const clearedFirst = await db().attempt(`
      begin;
      update auth.users set encrypted_password = null where id = '${OTHER}';
      update auth.users set encrypted_password = 'attacker-hash' where id = '${OTHER}';
      commit;
    `);
    expect(direct.said).toMatch(/Password change requires fresh proof/);
    expect(clearedFirst.said).toMatch(/Password change requires fresh proof/);
  });

  it("refuses an inactive or different session before minting authority", async () => {
    const missing = await db().attempt(asServiceRole(`
      select public.authorize_account_password_change(
        '${OWNER}', '${OTHER_SESSION}', 'account',
        'aa000000-0000-4000-8000-000000000003'
      )
    `));

    expect(missing.ok).toBe(false);
    expect(missing.said).toMatch(/session is not active/);
  });

  it("lets no browser role mint or inspect a password proof", async () => {
    for (const [role, sub] of [
      ["anon", null],
      ["authenticated", OWNER],
    ] as const) {
      const mint = await db().attempt(asBrowserRole(role, sub, `
        select public.authorize_account_password_change(
          '${OWNER}', '${SESSION}', 'account',
          'aa000000-0000-4000-8000-000000000004'
        )
      `));
      const read = await db().attempt(asBrowserRole(
        role,
        sub,
        "select user_id from pubmax_private.account_password_change_proofs",
      ));
      expect(mint.ok).toBe(false);
      expect(read.ok).toBe(false);
    }
  });

  it("rollback reopens the direct sink and reapply closes it again", async () => {
    db().applyFile(ROLLBACK);
    db().sql(`
      update auth.users set encrypted_password = 'rollback-hash'
      where id = '${OWNER}'
    `);
    expect(db().sql(`select encrypted_password from auth.users where id = '${OWNER}'`))
      .toBe("rollback-hash");

    db().applyFile(MIGRATION);
    const refused = await db().attempt(`
      update auth.users set encrypted_password = 'direct-again'
      where id = '${OWNER}'
    `);
    expect(refused.ok).toBe(false);
  });
});
