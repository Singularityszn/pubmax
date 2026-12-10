import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { asServiceRole, postgresSkipReason, startPostgres, type PostgresSession } from "./helpers/postgres";

const migrations = join(process.cwd(), "supabase/migrations");
const forward = "20261210120000_0316_post_0306_privilege_cleanup.sql";
const rollback = "20261210120000_0316_post_0306_privilege_cleanup_rollback.sql";
const archiveTables = [
  "deleted_account_records", "retired_handles", "profile_cover_illegal_evidence", "price_snapshots", "price_snapshot_rows",
];
const reader = (table: string) => `select has_table_privilege('posthog_reader', 'public.${table}', 'select')`;
const service = (privilege: string) =>
  `select has_table_privilege('service_role', 'public.profile_cover_illegal_evidence', '${privilege}')`;
const exists = (signature: string) => `select to_regprocedure('${signature}') is not null`;
const stamp = "public.stamp_profile_tombstone_on_auth_user_delete()";
const oldReview = "public.review_social_story(uuid, text, integer)";
const newReview = "public.review_social_story(uuid, text, integer, text)";

describe.skipIf(postgresSkipReason() !== null)("privilege cleanup after account deletion and direct publication (0316)", () => {
  let database: PostgresSession;
  beforeAll(async () => {
    database = await startPostgres({ label: "post-deletion-privilege-cleanup-0316" });
    database.applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
    for (const name of readdirSync(migrations).filter((name) => name.endsWith(".sql") && name < forward).sort()) {
      database.applyFile(join(migrations, name));
    }
    database.sql(`create role posthog_reader login;
      grant select on ${[...archiveTables, "plans"].map((table) => `public.${table}`).join(", ")} to posthog_reader;`);
  }, 300_000);

  afterAll(async () => database?.stop());

  it("closes the four gaps, keeps the app's calls, and the rollback restores what it says", async () => {
    for (const table of archiveTables) expect(database.sql(reader(table))).toBe("t");
    expect(database.sql(service("update"))).toBe("t");
    expect(database.sql(exists(stamp))).toBe("t");
    expect(database.sql(exists(oldReview))).toBe("t");

    database.applyFile(join(migrations, forward));
    for (const table of archiveTables) expect(database.sql(reader(table))).toBe("f");
    expect(database.sql(reader("plans"))).toBe("t");
    for (const privilege of ["update", "delete", "truncate", "references", "trigger"]) {
      expect(database.sql(service(privilege))).toBe("f");
    }
    expect(database.sql(service("select"))).toBe("t");
    expect(database.sql(service("insert"))).toBe("t");
    expect(database.expectRefusal(asServiceRole("truncate public.profile_cover_illegal_evidence;"))).toMatch(/permission denied/);
    expect(database.sql(exists(stamp))).toBe("f");
    expect(database.sql(exists(oldReview))).toBe("f");
    const story = "01600000-0000-4000-8000-000000000001";
    expect(database.expectRefusal(asServiceRole(`select public.review_social_story('${story}','rejected',0);`)))
      .toMatch(/function public\.review_social_story\(unknown, unknown, integer\) does not exist/);
    expect(database.sql(asServiceRole(`select public.review_social_story('${story}','rejected',0,'terrorism');`))).toBe("f");

    database.applyFile(join(migrations, "rollback", rollback));
    expect(database.sql(service("delete"))).toBe("t");
    expect(database.sql(exists(stamp))).toBe("t");
    expect(database.sql(exists(oldReview))).toBe("t");
    expect(database.sql(exists(newReview))).toBe("t");
    expect(database.sql(reader("retired_handles"))).toBe("f");

    database.sql("drop owned by posthog_reader; drop role posthog_reader;");
    database.applyFile(join(migrations, forward));
    expect(database.sql(exists(oldReview))).toBe("f");
  });
});
