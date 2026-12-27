import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";
import { createOutings } from "@/lib/hostedOutings.server";
import { londonDateTimeInputFromIso } from "@/lib/planIntake";
import type { OutingRecord } from "@/lib/hostedOutings.server";
import { randomUUID } from "node:crypto";

const album = "20261227214100_0341_outing_album_files";
const migration = "20261227183000_0337_account_outings";
const owner = "7a323d85-0a12-41e2-821c-a18f97302199";
const guest = "6757f8fa-9121-4c24-a32c-71b498eed56c";

describe.skipIf(postgresSkipReason())("Account outings (0337)", () => {
  let pg: PostgresSession;
  beforeAll(async () => { pg = await startMigratedPostgres({ label: "account-outings" }); });
  afterAll(() => pg?.stop());

  it("keeps the private roster behind the server and rolls back cleanly", () => {
    const table = "select to_regclass('pubmax_private.outing_guests') is not null";
    expect(pg.sql(table)).toBe("t");
    pg.applyFileTransactional("supabase/migrations/rollback/" + album + "_rollback.sql");
    expect(pg.sql("select to_regclass('public.outing_album_files') is null")).toBe("t");
    pg.applyFileTransactional("supabase/migrations/rollback/" + migration + "_rollback.sql");
    expect(pg.sql(table)).toBe("f");
    pg.applyFileTransactional("supabase/migrations/" + migration + ".sql");
    expect(pg.sql(table)).toBe("t");
    pg.applyFileTransactional("supabase/migrations/" + album + ".sql");
    for (const role of ["anon", "authenticated"]) {
      pg.expectRefusal(`set role ${role}; select * from public.outing_album_files`);
      pg.expectRefusal(`set role ${role}; select * from pubmax_private.outing_guests`);
      pg.expectRefusal(`set role ${role}; select * from pubmax_private.outing_publishers`);
      pg.expectRefusal(`set role ${role}; select pubmax_private.outing_blocks('date')`);
      pg.expectRefusal(`set role ${role}; select public.outing_store('home', '${owner}', '{}')`);
    }
  });

  it("removes subscriber data on account deletion and rolls back the audience store (0342)", () => {
    const audience = "20261227213000_0342_organiser_audience";
    const table = "select to_regclass('pubmax_private.organiser_subscribers') is not null";
    pg.applyFileTransactional("supabase/migrations/rollback/" + audience + "_rollback.sql");
    expect(pg.sql(table)).toBe("f");
    pg.applyFileTransactional("supabase/migrations/" + audience + ".sql");
    expect(pg.sql(table)).toBe("t");
    for (const role of ["anon", "authenticated"]) {
      pg.expectRefusal(`set role ${role}; select * from pubmax_private.organiser_reviews`);
      pg.expectRefusal(`set role ${role}; select * from pubmax_private.organiser_subscribers`);
      pg.expectRefusal(`set role ${role}; select public.organiser_audience('export', '${owner}', '{}')`);
    }
    const user = randomUUID();
    pg.sql(`insert into auth.users(id) values ('${user}');
      insert into pubmax_private.organiser_reviews(owner_id) values ('${user}');
      insert into pubmax_private.organiser_subscribers(owner_id,address_key,address,name,source)
      values ('${user}','key','synthetic@example.org','Guest','Form');
      delete from auth.users where id='${user}'`);
    for (const name of ["reviews", "subscribers"]) {
      expect(pg.sql("select count(*) from pubmax_private.organiser_" + name)).toBe("0");
    }
  });

  it("invalidates stale writes after account deletion and removes expired dates and subscriptions", async () => {
    pg.sql(`insert into auth.users(id) values ('${owner}'), ('${guest}')`);
    const rpc = (op: string, data: unknown, user = owner) =>
      `set role service_role; select public.outing_store('${op}','${user}','${JSON.stringify(data).replaceAll("'", "''")}')`;
    const store = createOutings(Date.now);
    const { id } = store.create(randomUUID(), {
      title: "Open event", format: "walk", meetingPoint: "Private location", start: londonDateTimeInputFromIso(new Date(Date.now()+3600_000).toISOString()),
      finish: "", visibility: "public", fallback: "", hideGuests: true, after: "", capacity: 4, weeks: 1,
      organiser: "Walkers", targetPence: 0, question: "",
    }, "create")!;
    pg.sql(rpc("create", { nonce: randomUUID(), dates: store.snapshot() }));
    const read = () => JSON.parse(pg.sql(rpc("load", { id }))) as OutingRecord & { version: number };
    const loaded = read();
    const club = loaded.info.date.host;
    const actor = randomUUID();
    const next = createOutings(Date.now, [loaded]);
    next.run(actor, id, "", { type: "register", names: ["Guest"], standby: true });
    const write = rpc("commit", { actor, id, version: loaded.version, ...next.snapshot()[0] }, guest);
    expect((await pg.concurrentResults([write, write])).sort()).toEqual(["false", "true"]);
    const pending = read();
    const confirmed = createOutings(Date.now, [pending]);
    confirmed.run(pending.info.owner, id, "", { type: "approve", id: actor });
    confirmed.run(actor, id, "", { type: "follow" });
    confirmed.run(pending.info.owner, id, "", { type: "activity", input: { type: "album", enabled: true } });
    const addPhoto = (by: string) => confirmed.run(by, id, "", {
      type: "activity", input: { type: "photo", jpeg: "data:image/jpeg;base64,abcd", audience: "public" },
    })!.activities!.photos.at(-1)!.id;
    const guestPhoto = addPhoto(actor);
    const ownerPhoto = addPhoto(pending.info.owner);
    const due = confirmed.snapshot()[0]!;
    due.info.scheduled = Date.now() - 1000;
    const commit = rpc("commit", { actor, id, version: pending.version, ...due });
    pg.expectRefusal(commit);
    pg.sql(`set role service_role; insert into public.outing_album_files(id,owner_id) values
      ('${guestPhoto}','${guest}'), ('${ownerPhoto}','${owner}')`);
    expect(pg.sql(commit)).toBe("true");
    const dueFiles = () => pg.sql("select id from public.outing_album_files where delete_after <= now() order by id");
    expect(dueFiles()).toBe("");
    const scheduled = read();
    const sweep = rpc("purge", {});
    pg.expectRefusal(`begin; ${sweep}; select 1/0; commit`);
    expect(read()).toEqual(scheduled);
    expect(await pg.concurrentResults([sweep, sweep])).toEqual(["true", "true"]);
    expect(read().version).toBe(scheduled.version + 1);
    expect(read().info.scheduled).toBeNull();
    expect(read().guests.find(row => row.id === actor)?.delivered).toBe(0);
    const before = read();
    pg.sql(`delete from auth.users where id='${guest}'`);
    expect(read().guests).toHaveLength(1);
    expect(dueFiles()).toBe(guestPhoto);
    expect(pg.sql(rpc("commit", { actor, id, ...before }))).toBe("false");
    const follow = () => JSON.parse(pg.sql(rpc("subscription", { club, enabled: true }))).subscription;
    const subscription = follow();
    const feed = () => pg.sql(rpc("calendar", { club, subscription }));
    expect(feed()).toContain("Open event");
    expect(feed()).not.toContain("Private location");
    pg.sql(rpc("subscription", { club, enabled: false }));
    expect(feed()).toBe("");
    expect(follow()).not.toBe(subscription);
    pg.sql(`update pubmax_private.outing_dates set expires_at=now()-interval '1 second' where id='${id}'`);
    expect(pg.sql(rpc("load", { id }))).toBe("");
    pg.sql(rpc("purge", {}));
    expect(dueFiles().split("\n")).toEqual([guestPhoto, ownerPhoto].sort());
    for (const name of ["guests", "dates", "follows", "clubs"]) {
      expect(pg.sql("select count(*) from pubmax_private.outing_" + name)).toBe("0");
    }
  });
});
