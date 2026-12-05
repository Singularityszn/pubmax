import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectionEnvironment, snapshotImportSql, snapshotRecord } from "@/scripts/import_price_snapshots.mjs";
import { asBrowserRole, postgresSkipReason, startPostgres, type PostgresSession } from "./helpers/postgres";

const migrations = join(process.cwd(), "supabase/migrations");
const migration = "20261205180000_0307_price_snapshot_archive.sql";
const scratch = mkdtempSync(join(tmpdir(), "price-snapshot-import-"));
let session: PostgresSession | undefined;

function db(): PostgresSession {
  if (!session) throw new Error("PostgreSQL session unavailable");
  return session;
}

const drink = snapshotRecord("drink_price_updates/prices_20260726.json", JSON.stringify({
  version: 1,
  generatedAt: "2026-07-26T08:00:00.000Z",
  reviewedImports: [{ sourceId: "youngs-official" }],
  updates: [{ venueKey: "a", drinkName: "Pale's Ale", priceGbp: 6.1 }, { venueKey: "b", drinkName: "Stout", priceGbp: 5.9 }],
}));
const food = snapshotRecord("food_price_updates/prices_20260711.json", JSON.stringify({
  version: 1,
  generatedAt: "2026-07-11T08:00:00.000Z",
  updates: [{ venueKey: "a", itemName: "Chips", priceGbp: 4.5 }],
}));

function load(records: ReturnType<typeof snapshotRecord>[]): void {
  const file = join(scratch, "import.sql");
  writeFileSync(file, snapshotImportSql(records));
  db().applyFile(file);
}

const counts = () => db().sql(`select source_file || ':' || row_count || ':' || (select count(*) from public.price_snapshot_rows r where r.source_file = s.source_file) from public.price_snapshots s order by source_file`);

describe("snapshot import connection URI", () => {
  it.each([
    ["postgresql://user@host1:5432,host2:5433/db", "host1,host2", "5432,5433"],
    ["postgresql://user@[::1]:5432/db", "::1", "5432"],
    ["postgresql://user@%2Fvar%2Frun%2Fpostgresql/db", "/var/run/postgresql", ""],
    ["postgresql://user@host1,host2:5433/db", "host1,host2", ",5433"],
  ])("translates libpq hosts in %s", (url, host, port) => {
    expect(connectionEnvironment(url, {})).toMatchObject({ PGHOST: host, PGPORT: port, PGUSER: "user", PGDATABASE: "db" });
  });

  it("uses query parameters in preference to the authority", () => {
    expect(connectionEnvironment("postgresql://user@host1:5432/db?host=other&port=6543", {}))
      .toMatchObject({ PGHOST: "other", PGPORT: "6543" });
  });
});

describe.skipIf(postgresSkipReason() !== null)("dated price snapshot archive", () => {
  beforeAll(async () => {
    session = await startPostgres({ label: "price-snapshots", database: "pubmax_price_snapshots" });
    db().applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
    for (const name of readdirSync(migrations).filter((name) => name.endsWith(".sql") && name < migration).sort()) {
      db().applyFile(join(migrations, name));
    }
    db().applyFile(join(migrations, migration));
  }, 600_000);

  afterAll(async () => {
    await session?.stop();
    rmSync(scratch, { recursive: true, force: true });
  });

  it("stores every row once, keeps the envelope, and loads again without change", () => {
    load([drink, food]);
    load([drink, food]);
    expect(counts()).toBe("drink_price_updates/prices_20260726.json:2:2\nfood_price_updates/prices_20260711.json:1:1");
    expect(db().sql(`select envelope::text from public.price_snapshots where kind = 'drink'`))
      .toBe(`{"version": 1, "generatedAt": "2026-07-26T08:00:00.000Z", "reviewedImports": [{"sourceId": "youngs-official"}]}`);
    expect(db().sql(`select row_data->>'drinkName' from public.price_snapshot_rows where row_index = 0 and source_file like 'drink%'`)).toBe("Pale's Ale");
  });

  it("refuses a load whose file differs from what is stored, and changes nothing", () => {
    const changed = { ...drink, rows: [{ ...drink.rows[0], priceGbp: 0 }, drink.rows[1]] };
    expect(() => load([changed])).toThrow(/1 stored row\(s\) differ/);
    const longer = { ...food, rows: [...food.rows, { venueKey: "b", itemName: "Pie", priceGbp: 9 }] };
    expect(() => load([longer])).toThrow(/differ/);
    expect(counts()).toBe("drink_price_updates/prices_20260726.json:2:2\nfood_price_updates/prices_20260711.json:1:1");
    expect(db().sql(`select row_data->>'priceGbp' from public.price_snapshot_rows where row_index = 0 and source_file like 'drink%'`)).toBe("6.1");
  });

  it("gives the browser roles nothing", () => {
    for (const role of ["anon", "authenticated"] as const) {
      for (const table of ["price_snapshots", "price_snapshot_rows"]) {
        expect(db().expectRefusal(asBrowserRole(role, null, `select 1 from public.${table}`))).toMatch(/permission denied/);
      }
    }
    expect(db().sql(`set role service_role; select count(*) from public.price_snapshot_rows`)).toBe("3");
  });

  it("rolls back", () => {
    db().applyFile(join(migrations, "rollback", migration.replace(".sql", "_rollback.sql")));
    expect(db().sql(`select to_regclass('public.price_snapshots') is null and to_regclass('public.price_snapshot_rows') is null`)).toBe("t");
  });
});
