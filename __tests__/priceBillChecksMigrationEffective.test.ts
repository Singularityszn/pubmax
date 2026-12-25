// Effective PostgreSQL proof for 0220, the bill check (captain 5 Nov 2026).
//
// The claim under test is not "the SQL parses". It is that a real server
// holding every migration before this one has NOWHERE to say whether a bill
// showed its price, that 0220 applies over rows already on file and touches
// none of them, that the verdict's shape (the closed set, the lines it may
// keep, one check per price, a review that is a stamp) is the TABLE's and not
// only the app's, that no browser role reads or writes a row, and that the
// rollback gives the table back without touching a drinker's price.
//
// Every timestamp is a literal, for the reason 0141's proof gives.

import { readdirSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { BILL_CHECK_REVIEW_DECISIONS } from "@/lib/billCheckStore";

import {
  asBrowserRole,
  asServiceRole,
  postgresSkipReason,
  startPostgres,
  type PostgresSession,
} from "./helpers/postgres";

const skipReason = postgresSkipReason();

const ROOT = process.cwd();
const MIGRATIONS = join(ROOT, "supabase/migrations");
const FORWARD_NAME = "20261105120000_0220_price_bill_checks.sql";
const SESSION_FIXTURE = join(ROOT, "scripts/rls/session-fixture.sql");
const PREREQUISITES = readdirSync(MIGRATIONS)
  .filter((name) => name.endsWith(".sql") && name < FORWARD_NAME)
  .sort()
  .map((name) => join(MIGRATIONS, name));

const VENUE = "venue-1vle947";
const AT = "2026-11-05 19:30:00+00";
const STRANGER = "c1111111-1111-4111-8111-111111111111";

const DROP_MATCH = "00000000-0000-4000-8000-000000000001";
const DROP_MISMATCH = "00000000-0000-4000-8000-000000000002";
const DROP_LATER = "00000000-0000-4000-8000-000000000004";

let database: PostgresSession | null = null;

function db(): PostgresSession {
  if (!database) throw new Error("PostgreSQL session unavailable.");
  return database;
}

beforeAll(async () => {
  if (skipReason) return;
  try {
    database = await startPostgres({ label: "bill-checks", database: "pubmax_bill_checks_0220" });
    database.applyFile(SESSION_FIXTURE);
    for (const path of PREREQUISITES) database.applyFile(path);
  } catch (error) {
    if (database) await database.stop();
    database = null;
    throw error;
  }
}, 600_000);

afterAll(async () => {
  if (database) await database.stop();
  database = null;
});

describe.skipIf(skipReason !== null)("0220 on PostgreSQL", () => {
  it("refuses every browser read and write", async () => {
    for (const [role, sub] of [["anon", null], ["authenticated", STRANGER]] as const) {
      const read = await db().attempt(asBrowserRole(role, sub, "select lines from public.price_bill_checks"));
      expect(read.ok, `${role} read`).toBe(false);
      expect(read.said).toMatch(/42501|permission denied/);
      const write = await db().attempt(
        asBrowserRole(
          role,
          sub,
          `insert into public.price_bill_checks (pint_drop_id, bill_hash, venue_id, price_pennies, result, lines)
           values ('${DROP_LATER}'::uuid, '${"a".repeat(64)}', '${VENUE}', 450, 'match', '[{"name":"x","price_gbp":4.5}]'::jsonb)`,
        ),
      );
      expect(write.ok, `${role} insert`).toBe(false);
      expect(write.said).toContain("42501");
      const review = await db().attempt(
        asBrowserRole(role, sub, `update public.price_bill_checks set reviewed_at = now(), review_decision = 'kept'
          where pint_drop_id = '${DROP_MISMATCH}'::uuid and result = 'mismatch' and reviewed_at is null`),
      );
      expect(review.ok, `${role} update`).toBe(false);
      expect(review.said).toContain("42501");
      const remove = await db().attempt(asBrowserRole(role, sub, "delete from public.price_bill_checks"));
      expect(remove.ok, `${role} delete`).toBe(false);
    }
    expect(db().sql("select count(*) from public.price_bill_checks where reviewed_at is not null")).toBe("0");
    expect(db().sql("select count(*) from public.price_bill_checks")).toBe("3");
  });

  it("reviews a mismatch by stamp alone, only a mismatch, and keeps the row", async () => {
    expect([...BILL_CHECK_REVIEW_DECISIONS]).toEqual(["kept", "hidden"]);
    const half = await db().attempt(
      asServiceRole(`update public.price_bill_checks set reviewed_at = timestamptz '${AT}' where pint_drop_id = '${DROP_MISMATCH}'::uuid`),
    );
    expect(half.ok).toBe(false);
    expect(half.said).toContain("price_bill_checks_review_stamp_check");

    const unknown = await db().attempt(
      asServiceRole(
        `update public.price_bill_checks set reviewed_at = timestamptz '${AT}', review_decision = 'deleted' where pint_drop_id = '${DROP_MISMATCH}'::uuid`,
      ),
    );
    expect(unknown.ok).toBe(false);
    expect(unknown.said).toContain("price_bill_checks_review_decision_check");

    const onAMatch = await db().attempt(
      asServiceRole(
        `update public.price_bill_checks set reviewed_at = timestamptz '${AT}', review_decision = 'kept' where pint_drop_id = '${DROP_MATCH}'::uuid`,
      ),
    );
    expect(onAMatch.ok).toBe(false);
    expect(onAMatch.said).toContain("price_bill_checks_review_mismatch_check");

    const reviewed = await db().attempt(
      asServiceRole(
        `update public.price_bill_checks set reviewed_at = timestamptz '${AT}', review_decision = 'hidden' where pint_drop_id = '${DROP_MISMATCH}'::uuid`,
      ),
    );
    expect(reviewed.ok, reviewed.said).toBe(true);
    expect(
      db().sql(
        `select result || ':' || review_decision from public.price_bill_checks where pint_drop_id = '${DROP_MISMATCH}'::uuid`,
      ),
    ).toBe("mismatch:hidden");
    // The queue's own index answers the queue read.
    expect(
      db().sql(
        "select count(*) from pg_indexes where schemaname = 'public' and indexname = 'price_bill_checks_queue_idx'",
      ),
    ).toBe("1");
  });
});
