import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

const skip = postgresSkipReason();
const name = "20261205150000_0305_private_identity_birth_date_optional";
const forward = join(process.cwd(), `supabase/migrations/${name}.sql`);
const rollback = join(process.cwd(), `supabase/migrations/rollback/${name}_rollback.sql`);
const legacyOwner = "e0000000-0000-4000-8000-000000000011";
const newOwner = "e0000000-0000-4000-8000-000000000012";
let session: PostgresSession;

// The columns lib/privateIdentityStore.ts inserts on a first details save.
const detailsInsert = (owner: string) => asServiceRole(`insert into public.private_account_identities
  (user_id, full_name, gender) values ('${owner}', 'Sam Rivers', 'woman')`);

beforeAll(async () => {
  if (skip) return;
  session = await startMigratedPostgres({ label: "private-identity-birth-date", database: "private_identity_birth_date" });
});
afterAll(async () => { await session?.stop(); });

describe.skipIf(skip !== null)("a private details row needs no date of birth", () => {
  it("saves details with no date, keeps stored dates, and guards the rollback", async () => {
    session.sql(`insert into auth.users(id) values ('${legacyOwner}'), ('${newOwner}')`);
    session.applyFile(rollback);
    expect((await session.attempt(detailsInsert(newOwner))).ok).toBe(false);
    session.sql(asServiceRole(`insert into public.private_account_identities (user_id, date_of_birth)
      values ('${legacyOwner}', date '1990-01-01')`));

    session.applyFile(forward);
    session.sql(detailsInsert(newOwner));
    expect(session.sql(`select date_of_birth is null from public.private_account_identities where user_id = '${newOwner}'`)).toBe("t");
    expect(session.sql(`select date_of_birth = date '1990-01-01' from public.private_account_identities where user_id = '${legacyOwner}'`)).toBe("t");

    expect(() => session.applyFile(rollback)).toThrow();
    expect(session.sql(`select date_of_birth is null from public.private_account_identities where user_id = '${newOwner}'`)).toBe("t");
    session.sql(`delete from public.private_account_identities where user_id = '${newOwner}'`);
    session.applyFile(rollback);
    expect((await session.attempt(detailsInsert(newOwner))).ok).toBe(false);
    session.applyFile(forward);
  });
});
