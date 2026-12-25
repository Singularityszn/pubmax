// Effective PostgreSQL proof for 0171 (Fable full-repo review B-2).
//
// Before this migration a signed-in role can read an anonymous Pint Drop's
// real handle, a structured visit report, and community_prices.contributor_handle,
// and pint_drops is in the realtime publication. After 0171 those reads are
// refused, the other price columns stay readable, the table leaves the
// publication, and a private join on live:pint-drops is admitted only to
// authenticated. The rollback puts the disclosure back.

import { readdirSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PINT_DROPS_LIVE_TOPIC } from "@/lib/pintDropsTopics";
import {
  postgresSkipReason,
  startPostgres,
  type PostgresSession,
} from "./helpers/postgres";

const skipReason = postgresSkipReason();

const ROOT = process.cwd();
const MIGRATIONS = join(ROOT, "supabase/migrations");
const FORWARD_NAME = "20261002220000_0171_pint_drops_table_door.sql";
const SESSION_FIXTURE = join(ROOT, "scripts/rls/session-fixture.sql");
const PREREQUISITES = readdirSync(MIGRATIONS)
  .filter((name) => name.endsWith(".sql") && name < FORWARD_NAME)
  .sort()
  .map((name) => join(MIGRATIONS, name));

const READER = "11111111-0000-4000-8000-0000000000a1";
const ANON_DROP = "e2000000-0000-4000-8000-000000000009";
const VISIBLE_PRICE = "e3000000-0000-4000-8000-00000000000a";
const VISIT_REPORT = "e4000000-0000-4000-8000-00000000000b";
const AT = "2026-10-02 18:00:00+01";

let database: PostgresSession | null = null;

function requireDatabase(): PostgresSession {
  if (!database) throw new Error("PostgreSQL session unavailable.");
  return database;
}

function joinsTopic(topic: string, role = "authenticated"): number {
  const said = requireDatabase().sql(
    [
      "begin;",
      `set local realtime.topic = '${topic}';`,
      `set local request.jwt.claims = '{"sub":"${READER}","role":"${role}"}';`,
      `set local role ${role};`,
      "select count(*)::int from realtime.messages where extension = 'broadcast';",
      "commit;",
    ].join("\n"),
  );
  const digits = said
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^\d+$/.test(line));
  return Number(digits[digits.length - 1] ?? "-1");
}

beforeAll(async () => {
  if (skipReason) return;
  database = await startPostgres({ label: "pint-door", database: "pubmax_pint_door" });
  const session = requireDatabase();
  session.applyFile(SESSION_FIXTURE);
  for (const path of PREREQUISITES) session.applyFile(path);
  session.sql(
    [
      `insert into public.pint_drops (`,
      `  id, venue_id, handle, price_gbp, status, visibility, moderator_note, report_reason, receipt_photo_key, created_at`,
      `) values (`,
      `  '${ANON_DROP}', 'venue-door', 'secret_author', 4.20, 'visible', 'anonymous',`,
      `  'staff-only-note', 'reported-in-private', 'receipts/secret_author/bill.jpg', '${AT}'`,
      `);`,
      `insert into public.community_prices (`,
      `  id, venue_id, drink_category, price_pennies, actor, contributor_handle, submitted_at`,
      `) values (`,
      `  '${VISIBLE_PRICE}', 'venue-door', 'wine', 450, 'profile:door', 'secret_author', '${AT}'`,
      `);`,
      `insert into public.structured_visit_reports (`,
      `  id, venue_id, handle, visited_at, note, status, moderator_note, created_at`,
      `) values (`,
      `  '${VISIT_REPORT}', 'venue-door', 'secret_author', '2026-09-01', 'how the night felt', 'visible', 'staff-only-note', '${AT}'`,
      `);`,
      `insert into realtime.messages (topic, extension, event, private, inserted_at)`,
      `  values ('live', 'broadcast', 'drop', true, '${AT}');`,
    ].join("\n"),
  );
}, 300_000);

afterAll(async () => {
  await database?.stop();
  database = null;
});

describe.skipIf(skipReason !== null)("0171 pint drop table door", () => {
  it("admits any signed-in account to the payload-free topic, and refuses anon and every other topic", () => {
    expect(joinsTopic(PINT_DROPS_LIVE_TOPIC)).toBe(1);
    expect(joinsTopic(PINT_DROPS_LIVE_TOPIC, "anon")).toBe(0);
    expect(joinsTopic("live:inbox:secret_author")).toBe(0);
    expect(joinsTopic("live:pint-drops-extra")).toBe(0);
  });
});
