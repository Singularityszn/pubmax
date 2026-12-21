import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { asServiceRole, postgresSkipReason, startPostgres, type PostgresSession } from "./helpers/postgres";
import { postgresPoll } from "./helpers/postgresPoll";

const skip = postgresSkipReason();
const root = join(process.cwd(), "supabase/migrations");
const migration = "20261202000100_0287_price_points.sql";
const user = "a0000000-0000-4000-8000-000000000287";
let database: PostgresSession;
let profile: string;
const points = () => database.sql("select coalesce(sum(points), 0) from pubmax_private.price_points_ledger");
function log(pub = "pub-points", price = 5, bill = false, at = "statement_timestamp()",
  owner = { profileId: profile, handle: "price_hero" }) {
  return `select public.create_one_tap_price_pair_atomic('${pub}', 'beer', ${price * 100}, 'profile:${owner.profileId}',
    '${owner.handle}', ${at}, jsonb_build_object('venue_id', '${pub}', 'handle', '${owner.handle}', 'drink', 'Beer',
    'measure', 'pint', 'price_gbp', ${price}, 'price_evidence', 'unchecked', 'passed_down_note', '', 'era', '',
    'vibe_tags', '[]'::jsonb, 'visibility', 'public', 'status', 'visible', 'provenance', 'contributor',
    'receipt_photo_key', ${bill ? "'bill.jpg'" : "null"}, 'created_at', ${at}, 'report_count', 0))`;
}
function save(pub?: string, price?: number, bill?: boolean) {
  return JSON.parse(database.sql(asServiceRole(log(pub, price, bill))));
}
function standalone(pub: string, price = 5, at = "statement_timestamp()", handle = "price_hero", bill = false) {
  return database.sql(asServiceRole(`insert into public.pint_drops
    (id, venue_id, handle, drink, measure, price_gbp, price_evidence, passed_down_note, era, provenance, status, visibility, created_at, receipt_photo_key)
    values (extensions.gen_random_uuid(), '${pub}', '${handle}', 'Beer', 'pint', ${price}, 'unchecked', '', '',
      'contributor', 'visible', 'public', ${at}, ${bill ? "'bill.jpg'" : "null"}) returning id`));
}
beforeAll(async () => {
  if (skip) return;
  database = await startPostgres({ label: "price-points-0287" });
  database.applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
  for (const file of readdirSync(root).filter((name) => name.endsWith(".sql") && name < migration).sort()) database.applyFile(join(root, file));
  database.sql(`insert into auth.users(id) values ('${user}')`);
  profile = JSON.parse(database.sql(`select public.claim_pubmaxx_handle('${user}', 'price_hero')`)).profile_id;
  database.sql(`update public.profile_handle_aliases set claimed_at = now() - interval '60 days' where profile_id = '${profile}'`);
  expect(database.sql("select to_regclass('pubmax_private.price_points_ledger') is null")).toBe("t");
  expect(save("before-migration").created).toBe(true);
  database.applyFile(join(root, migration));
  expect(points()).toBe("0");
}, 600_000);
afterAll(async () => { if (database) await database.stop(); });
beforeEach(() => {
  if (skip) return;
  // Awards use the database clock. Start the fixture after the reset if a
  // sequence of writes could straddle London midnight, including during BST.
  database.sql(`
    with reset as (
      select ((statement_timestamp() at time zone 'Europe/London')::date + 1)::timestamp
        at time zone 'Europe/London' as midnight
    )
    select pg_sleep_until(midnight) from reset where midnight <= clock_timestamp() + interval '5 seconds';
    truncate public.pint_drops, public.community_prices, pubmax_private.price_point_writes cascade;
  `);
});

describe.skipIf(skip !== null)("price points", () => {
  it("awards a new price and bill atomically, then refuses duplicate and cooldown farming", () => {
    const first = save(undefined, 5, true);
    expect(points()).toBe("15");
    expect(database.sql(asServiceRole(`select public.price_points_earned('${first.drop.id}', '${profile}')`))).toBe("15");
    expect(save().created).toBe(false);
    expect(database.sql(asServiceRole(log(undefined, 5, false, "statement_timestamp() + interval '10 seconds'")))).toContain('"created": true');
    expect(points()).toBe("15");
    database.sql(`update public.community_prices set hidden_at = now(), moderated_at = now() where id = '${first.price.id}'`);
    expect(points()).toBe("15");
  });
  it("gives a correction bonus but only the base for the same recent price", () => {
    database.sql(`insert into public.community_prices(venue_id, drink_category, price_pennies, actor, submitted_at)
      values ('pub-points', 'beer', 500, 'another-person', now() - interval '1 day'),
        ('pub-corrected', 'beer', 500, 'another-person', now() - interval '1 day')`);
    save();
    expect(points()).toBe("5");
    save("pub-corrected", 6);
    expect(points()).toBe("15");
  });
  it.each([
    ["paired", "paired"], ["paired", "standalone"],
    ["standalone", "paired"], ["standalone", "standalone"],
  ])("refuses an unchanged price after 25 hours from %s to %s", (first, second) => {
    const at = "statement_timestamp() - interval '25 hours'";
    if (first === "paired") database.sql(asServiceRole(log("duplicate", 5, false, at)));
    else standalone("duplicate", 5, at);
    expect(points()).toBe("10");
    database.sql("update pubmax_private.price_points_ledger set created_at = now() - interval '25 hours'");
    const id = second === "paired" ? save("duplicate").drop.id : standalone("duplicate");
    expect(database.sql(asServiceRole(`select public.price_points_earned('${id}', '${profile}')`))).toBe("0");
    database.sql(`update public.pint_drops set price_evidence = 'receipt' where id = '${id}'`);
    expect(points()).toBe("10");
  });
  it.each(["paired", "standalone"])("refuses a delayed duplicate older than an existing %s price", (form) => {
    if (form === "paired") save("delayed-duplicate");
    else standalone("delayed-duplicate");
    expect(points()).toBe("10");
    database.sql("update pubmax_private.price_points_ledger set created_at = now() - interval '25 hours'");
    const id = standalone("delayed-duplicate", 5, "statement_timestamp() - interval '25 hours'");
    expect(database.sql(asServiceRole(`select public.price_points_earned('${id}', '${profile}')`))).toBe("0");
    expect(points()).toBe("10");
  });
  it.each([
    ["paired", 500, "1 day", "5"], ["standalone", 500, "1 day", "5"],
    ["paired", 600, "1 day", "10"], ["standalone", 600, "1 day", "10"],
    ["paired", 500, "31 days", "10"], ["standalone", 500, "31 days", "10"],
  ])("scores %s against a %i penny community price aged %s", (form, price, age, expected) => {
    database.sql(`insert into public.community_prices(venue_id, drink_category, price_pennies, actor, submitted_at)
      values ('community-only', 'beer', ${price}, 'another-person', now() - interval '${age}')`);
    if (form === "paired") save("community-only");
    else standalone("community-only");
    expect(points()).toBe(expected);
  });
  describe.each(["paired", "standalone"])("%s prior Pint Drop evidence", (form) => {
    it.each([
      ["public", "visible", "5"], ["anonymous", "visible", "5"],
      ["friends", "visible", "10"], ["legacy", "visible", "10"],
      ["public", "hidden", "10"], ["anonymous", "hidden", "10"],
    ])("scores a same-price follow-up to a %s, %s drop at %s points", (visibility, status, expected) => {
      database.sql(asServiceRole(`insert into public.pint_drops
        (id, venue_id, handle, drink, measure, price_gbp, price_evidence, passed_down_note, era, provenance, status, visibility, created_at)
        values (extensions.gen_random_uuid(), 'prior-drop', 'another_person', 'Beer', 'pint', 5, 'unchecked', '', '',
          'contributor', '${status}', '${visibility}', statement_timestamp() - interval '1 day')`));
      const id = form === "paired" ? save("prior-drop").drop.id : standalone("prior-drop");
      expect(database.sql(asServiceRole(`select public.price_points_earned('${id}', '${profile}')`))).toBe(expected);
    });
  });
  it.each([0, 5])("registers a delayed Round share after a rename with %i earlier awards", (earlierAwards) => {
    const roundUser = `a0000000-0000-4000-8000-00000000028${earlierAwards}`;
    database.sql(`insert into auth.users(id) values ('${roundUser}')`);
    const before = `round_before_${earlierAwards}`;
    const after = `round_after_${earlierAwards}`;
    const roundProfile = JSON.parse(database.sql(`select public.claim_pubmaxx_handle('${roundUser}', '${before}')`)).profile_id;
    for (let i = 0; i < earlierAwards; i++) standalone(`round-cap-${i}`, 5, "statement_timestamp()", before);
    expect(points()).toBe(earlierAwards === 5 ? "50" : "0");
    expect(JSON.parse(database.sql(`select public.rename_pubmaxx_handle('${roundUser}', '${after}')`)).ok).toBe(true);
    const id = standalone("delayed-round", 5, "statement_timestamp() - interval '1 day'", after);
    expect(database.sql(asServiceRole(`select logged from public.read_price_points('${roundProfile}') where drop_id = '${id}'`))).toBe(earlierAwards === 5 ? "0" : "10");
    database.sql(`update public.pint_drops set price_evidence = 'receipt' where id = '${id}'`);
    expect(database.sql(asServiceRole(`select checked from public.read_price_points('${roundProfile}') where drop_id = '${id}'`))).toBe(earlierAwards === 5 ? "0" : "10");
    expect(points()).toBe(earlierAwards === 5 ? "50" : "20");
  });
  it.each([
    ["paired", 0], ["paired", 5], ["standalone", 0], ["standalone", 5],
  ] as const)("registers an in-flight %s insert under a retired handle with %i earlier awards", (form, earlierAwards) => {
    const flightUser = `a1000000-${form === "paired" ? "0001" : "0002"}-4000-8000-00000000028${earlierAwards}`;
    const handle = `flight_${form}_${earlierAwards}`;
    database.sql(`insert into auth.users(id) values ('${flightUser}')`);
    const profileId = JSON.parse(database.sql(`select public.claim_pubmaxx_handle('${flightUser}', '${handle}')`)).profile_id;
    for (let i = 0; i < earlierAwards; i++) standalone(`flight-cap-${i}`, 5, "statement_timestamp()", handle);
    expect(points()).toBe(earlierAwards === 5 ? "50" : "0");
    expect(JSON.parse(database.sql(`select public.rename_pubmaxx_handle('${flightUser}', '${handle}_new')`)).ok).toBe(true);
    const id = form === "paired"
      ? JSON.parse(database.sql(asServiceRole(log("in-flight", 5, false, "statement_timestamp()", { profileId, handle })))).drop.id
      : standalone("in-flight", 5, "statement_timestamp()", handle);
    expect(database.sql(asServiceRole(`select logged from public.read_price_points('${profileId}') where drop_id = '${id}'`))).toBe(earlierAwards === 5 ? "0" : "10");
    database.sql(`update public.pint_drops set price_evidence = 'receipt' where id = '${id}'`);
    expect(database.sql(asServiceRole(`select checked from public.read_price_points('${profileId}') where drop_id = '${id}'`))).toBe(earlierAwards === 5 ? "0" : "10");
    expect(points()).toBe(earlierAwards === 5 ? "50" : "20");
  });
  it("serialises concurrent awards and caps all price points at 50", async () => {
    await database.concurrentResults(Array.from({ length: 8 }, (_, i) => asServiceRole(log(`pub-${i}`, 5, true))));
    expect(points()).toBe("50");
    database.sql("update public.pint_drops set price_evidence = 'receipt'");
    expect(points()).toBe("50");
  });
  it("caps a later checked award and never grants it twice", () => {
    save("a", 5, true); save("b", 5, true); const c = save("c", 5, true);
    database.sql(`update public.pint_drops set price_evidence = 'receipt' where id = '${c.drop.id}'`);
    expect(points()).toBe("50");
    database.sql(`update public.pint_drops set price_evidence = 'receipt' where id = '${c.drop.id}'`);
    expect(points()).toBe("50");
  });
  it("claws back a rejected observation and keeps the cooldown spent", () => {
    const first = save();
    database.sql(`update public.community_prices set hidden_at = now(), moderated_at = now() where id = '${first.price.id}'`);
    expect(points()).toBe("0");
    save(undefined, 6);
    expect(points()).toBe("0");
  });
  it.each([
    ["paired", "paired"], ["paired", "standalone"],
    ["standalone", "paired"], ["standalone", "standalone"],
  ])("keeps both awards for a changed price after 25 hours from %s to %s", (first, second) => {
    const at = "statement_timestamp() - interval '25 hours'";
    const firstId = first === "paired"
      ? JSON.parse(database.sql(asServiceRole(log("replacement", 5, false, at)))).drop.id
      : standalone("replacement", 5, at);
    expect(points()).toBe("10");
    database.sql("update pubmax_private.price_points_ledger set created_at = now() - interval '25 hours'");
    const secondId = second === "paired" ? save("replacement", 6).drop.id : standalone("replacement", 6);
    expect(points()).toBe("20");
    for (const id of [firstId, secondId]) {
      expect(database.sql(asServiceRole(`select public.price_points_earned('${id}', '${profile}')`))).toBe("10");
      expect(database.sql(asServiceRole(`select logged from public.read_price_points('${profile}') where drop_id = '${id}'`))).toBe("10");
    }
  });
  describe.each(["paired", "standalone"])("%s moderation", (form) => {
    function awardedDrop() {
      const id = form === "paired" ? save().drop.id : standalone("pub-points");
      database.sql(asServiceRole(`update public.pint_drops set price_evidence = 'receipt' where id = '${id}'`));
      return id;
    }
    function reportHide(id: string) {
      for (const actor of ["reporter-one", "reporter-two"]) {
        database.sql(asServiceRole(`select public.report_pint_drop_v2('${id}', '${actor}', 'wrong price', 2)`));
      }
      expect(database.sql(`select status || ':' || (moderated_at is null)::text from public.pint_drops where id = '${id}'`)).toBe("hidden:true");
    }
    it.each(["receipt", "moderator"])("retains a %s check completed during pending review", (evidence) => {
      const id = form === "paired" ? save(undefined, 5, true).drop.id
        : standalone("pub-points", 5, "statement_timestamp()", "price_hero", true);
      expect(points()).toBe("15");
      reportHide(id);
      const check = evidence === "receipt" ? "price_evidence = 'receipt'"
        : "confirmation_id = extensions.gen_random_uuid(), confirmed_at = clock_timestamp(), confirmation_basis = 'moderator'";
      database.sql(asServiceRole(`update public.pint_drops set ${check} where id = '${id}'`));
      expect(database.sql(asServiceRole(`select logged || ':' || checked from public.read_price_points('${profile}') where drop_id = '${id}'`))).toBe("15:10");
      save("cap-one", 5, true);
      save("cap-two", 5, true);
      expect(points()).toBe("50");
      const ledger = database.sql("select row_to_json(l) from pubmax_private.price_points_ledger l order by write_id, reason");
      database.sql(asServiceRole(`update public.pint_drops set status = 'visible', moderated_at = clock_timestamp() where id = '${id}'`));
      expect(database.sql(asServiceRole(`select public.price_points_earned('${id}', '${profile}')`))).toBe("25");
      expect(database.sql("select row_to_json(l) from pubmax_private.price_points_ledger l order by write_id, reason")).toBe(ledger);
      database.sql(asServiceRole(`update public.pint_drops set status = 'hidden', moderated_at = clock_timestamp() where id = '${id}'`));
      expect(database.sql(asServiceRole(`select public.price_points_earned('${id}', '${profile}')`))).toBe("0");
      database.sql(asServiceRole(`update public.pint_drops set status = 'visible', moderated_at = clock_timestamp() where id = '${id}'`));
      expect(database.sql(asServiceRole(`select public.price_points_earned('${id}', '${profile}')`))).toBe("25");
      expect(database.sql("select row_to_json(l) from pubmax_private.price_points_ledger l order by write_id, reason")).toBe(ledger);
    });
    it("preserves report-hidden awards and restores without spending another cap or cooldown", () => {
      const id = awardedDrop();
      const ledger = database.sql("select row_to_json(l) from pubmax_private.price_points_ledger l order by write_id, reason");
      reportHide(id);
      expect(points()).toBe("20");
      database.sql(asServiceRole(`update public.pint_drops set status = 'visible', moderated_at = clock_timestamp() where id = '${id}'`));
      expect(database.sql("select row_to_json(l) from pubmax_private.price_points_ledger l order by write_id, reason")).toBe(ledger);
      save(undefined, 6);
      expect(points()).toBe("20");
      save("cap-one", 5, true);
      save("cap-two", 5, true);
      expect(points()).toBe("50");
    });
    it.each([false, true])("reverses only moderator rejection and restores original awards after report-hide=%s", (reported) => {
      const id = awardedDrop();
      const other = save("other");
      const ledger = database.sql("select row_to_json(l) from pubmax_private.price_points_ledger l order by write_id, reason");
      if (reported) reportHide(id);
      database.sql(asServiceRole(`update public.pint_drops set status = 'hidden', moderated_at = clock_timestamp() where id = '${id}'`));
      expect(database.sql(asServiceRole(`select public.price_points_earned('${id}', '${profile}')`))).toBe("0");
      expect(database.sql(asServiceRole(`select logged || ':' || checked from public.read_price_points('${profile}') where drop_id = '${id}'`))).toBe("0:0");
      expect(database.sql(asServiceRole(`select public.price_points_earned('${other.drop.id}', '${profile}')`))).toBe("10");
      database.sql(asServiceRole(`update public.pint_drops set status = 'visible', moderated_at = clock_timestamp() where id = '${id}'`));
      expect(database.sql(asServiceRole(`select logged || ':' || checked from public.read_price_points('${profile}') where drop_id = '${id}'`))).toBe("10:10");
      expect(database.sql("select row_to_json(l) from pubmax_private.price_points_ledger l order by write_id, reason")).toBe(ledger);
    });
  });
  it("rejects only the latest same-price observation version and restores its original award", () => {
    const first = JSON.parse(database.sql(asServiceRole(log("refresh", 5, false, "statement_timestamp() - interval '31 days'"))));
    database.sql(asServiceRole(`update public.pint_drops set price_evidence = 'receipt' where id = '${first.drop.id}'`));
    database.sql("update pubmax_private.price_points_ledger set created_at = now() - interval '31 days'");
    const latest = save("refresh");
    expect(latest.price.id).toBe(first.price.id);
    database.sql(asServiceRole(`update public.pint_drops set price_evidence = 'receipt' where id = '${latest.drop.id}'`));
    expect(points()).toBe("40");
    const ledger = database.sql("select row_to_json(l) from pubmax_private.price_points_ledger l order by write_id, reason");
    database.sql(asServiceRole(`update public.community_prices set hidden_at = clock_timestamp(), moderated_at = clock_timestamp() where id = '${latest.price.id}'`));
    expect(database.sql(asServiceRole(`select public.price_points_earned('${first.drop.id}', '${profile}')`))).toBe("20");
    expect(database.sql(asServiceRole(`select public.price_points_earned('${latest.drop.id}', '${profile}')`))).toBe("0");
    database.sql(asServiceRole(`update public.community_prices set hidden_at = null, moderated_at = clock_timestamp() where id = '${latest.price.id}'`));
    expect(database.sql("select row_to_json(l) from pubmax_private.price_points_ledger l order by write_id, reason")).toBe(ledger);
  });
  it("keeps either moderator rejection until both paired records are restored", () => {
    const first = save();
    database.sql(asServiceRole(`update public.community_prices set hidden_at = now(), moderated_at = clock_timestamp() where id = '${first.price.id}'`));
    database.sql(asServiceRole(`update public.pint_drops set status = 'hidden', moderated_at = clock_timestamp() where id = '${first.drop.id}'`));
    database.sql(asServiceRole(`update public.community_prices set hidden_at = null, moderated_at = clock_timestamp() where id = '${first.price.id}'`));
    expect(points()).toBe("0");
    database.sql(asServiceRole(`update public.pint_drops set status = 'visible', moderated_at = clock_timestamp() where id = '${first.drop.id}'`));
    expect(points()).toBe("10");
    database.sql(asServiceRole(`update public.community_prices set hidden_at = now(), moderated_at = clock_timestamp() where id = '${first.price.id}'`));
    database.sql(asServiceRole(`update public.pint_drops set status = 'hidden', moderated_at = clock_timestamp() where id = '${first.drop.id}'`));
    database.sql(asServiceRole(`update public.pint_drops set status = 'visible', moderated_at = clock_timestamp() where id = '${first.drop.id}'`));
    expect(points()).toBe("0");
    database.sql(asServiceRole(`update public.community_prices set hidden_at = null, moderated_at = clock_timestamp() where id = '${first.price.id}'`));
    expect(points()).toBe("10");
  });
  describe.each(["community", "drop"])("concurrent moderation with %s committing first", (firstRecord) => {
    it.each(["reject", "restore"])("keeps the community %s decision when restoring the drop", async (action) => {
      const first = save();
      database.sql(asServiceRole(`update public.pint_drops set status = 'hidden', moderated_at = clock_timestamp() where id = '${first.drop.id}'`));
      if (action === "restore") {
        database.sql(asServiceRole(`update public.community_prices set hidden_at = clock_timestamp(), moderated_at = clock_timestamp() where id = '${first.price.id}'`));
      }
      const community = `update public.community_prices set hidden_at = ${action === "reject" ? "clock_timestamp()" : "null"},
        moderated_at = clock_timestamp() where id = '${first.price.id}'`;
      const drop = `update public.pint_drops set status = 'visible', moderated_at = clock_timestamp() where id = '${first.drop.id}'`;
      const holder = spawn(database.psql, [...database.databaseArgs, "-X", "-qAt"], { stdio: ["pipe", "pipe", "pipe"] });
      let output = "";
      let errors = "";
      holder.stderr.on("data", (chunk) => { errors += String(chunk); });
      const finished = new Promise<void>((resolve, reject) => {
        holder.once("error", reject);
        holder.once("close", (code) => code === 0 ? resolve() : reject(new Error(errors)));
      });
      void finished.catch(() => {});
      const ready = new Promise<void>((resolve, reject) => {
        holder.stdout.on("data", (chunk) => {
          output += String(chunk);
          if (output.split(/\r?\n/).includes("MODERATION_HELD")) resolve();
        });
        holder.once("error", reject);
        holder.once("close", () => reject(new Error(`Moderator exited before release: ${errors}`)));
      });
      holder.stdin.write(`begin; ${asServiceRole(firstRecord === "community" ? community : drop)};\n\\echo MODERATION_HELD\n`);
      let arrival: Promise<string> | undefined;
      try {
        await ready;
        arrival = database.sqlAsync(`set application_name = 'price_points_moderation_waiter';
          ${asServiceRole(firstRecord === "community" ? drop : community)}`);
        void arrival.catch(() => {});
        await postgresPoll(() => database.sqlAsync(`select exists(select 1 from pg_stat_activity
          where application_name = 'price_points_moderation_waiter' and wait_event_type = 'Lock'
            and wait_event = 'advisory' and cardinality(pg_blocking_pids(pid)) > 0)`)).toBe("t");
      } finally {
        holder.stdin.end("commit;\n");
        await finished;
        await arrival;
      }
      expect(database.sql(asServiceRole(`select public.price_points_earned('${first.drop.id}', '${profile}')`))).toBe(action === "reject" ? "0" : "10");
      expect(database.sql(asServiceRole(`select logged || ':' || checked from public.read_price_points('${profile}') where drop_id = '${first.drop.id}'`))).toBe(action === "reject" ? "0:0" : "10:0");
    });
  });
  it("keeps the ledger private and reads the owner's awards", () => {
    const first = save();
    database.sql(`update public.pint_drops set visibility = 'anonymous' where id = '${first.drop.id}'`);
    expect(database.sql(asServiceRole(`select logged from public.read_price_points('${profile}')`))).toBe("10");
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect(database.expectRefusal(`set role ${role}; select * from pubmax_private.price_points_ledger`)).toContain("permission denied");
      expect(database.expectRefusal(`set role ${role}; update pubmax_private.price_points_ledger set points = 50`)).toContain("permission denied");
    }
    for (const role of ["anon", "authenticated"]) {
      expect(database.expectRefusal(`set role ${role}; select * from public.read_price_points('${profile}')`)).toContain("permission denied");
      expect(database.expectRefusal(`set role ${role}; select public.price_points_earned('${first.drop.id}', '${profile}')`)).toContain("permission denied");
    }
    expect(database.sql("select count(*) from pubmax_private.price_points_ledger where created_at < now() - interval '1 minute'")).toBe("0");
  });
  it("awards a standalone pint price and leaves other measures unscored", () => {
    database.sql(`insert into public.pint_drops
      (id, venue_id, handle, drink, measure, price_gbp, price_evidence, passed_down_note, era, provenance, status, visibility)
      values (extensions.gen_random_uuid(), 'standalone', 'price_hero', 'Beer', 'pint', 5, 'unchecked', '', '', 'contributor', 'visible', 'public'),
        (extensions.gen_random_uuid(), 'other-measure', 'price_hero', 'Beer', 'half', 3, 'unchecked', '', '', 'contributor', 'visible', 'public')`);
    expect(points()).toBe("10");
    expect(database.sql(asServiceRole(`select count(*) from public.read_price_points('${profile}') where logged = 0`))).toBe("1");
    standalone("other-measure", 3, "statement_timestamp() + interval '25 hours'");
    expect(points()).toBe("20");
  });
  it("rolls back the ledger without changing the price or drop", () => {
    save();
    database.applyFile(join(root, "rollback", migration.replace(".sql", "_rollback.sql")));
    expect(database.sql("select to_regclass('pubmax_private.price_points_ledger') is null")).toBe("t");
    expect(database.sql("select count(*) from public.pint_drops")).toBe("1");
    expect(save("after-rollback").created).toBe(true);
  });
});
