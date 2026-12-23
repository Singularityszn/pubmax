import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { matchesStrictBuildQuarantineIdentity } from "../scripts/lib/postcodeCoordinateConsistency.mjs";

const ROOT = process.cwd();
const BUILD_SCRIPT = resolve(
  process.env.POSTCODE_BUILD_SCRIPT ??
    join(ROOT, "scripts", "build_app_dataset.py"),
);
type QuarantineIdentity = {
  appPriceId: string;
  pubName: string;
  postcode: string;
  latitude: number;
  longitude: number;
  reason: string;
};
const QUARANTINED_ROWS = (
  JSON.parse(
    readFileSync(
      join(ROOT, "data", "postcode_coordinate_quarantine.json"),
      "utf8",
    ),
  ) as { rows: QuarantineIdentity[] }
).rows;
const tempDirs: string[] = [];

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    const next = text[index + 1];
    if (character === '"') {
      if (quoted && next === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === "," && !quoted) {
      row.push(field);
      field = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && next === "\n") index += 1;
      row.push(field);
      if (row.some(Boolean)) rows.push(row);
      row = [];
      field = "";
    } else {
      field += character;
    }
  }

  const [headers = [], ...values] = rows;
  return values.map((cells) =>
    Object.fromEntries(
      headers.map((header, index) => [header, cells[index] ?? ""]),
    ),
  );
}

function setupScratch(): string {
  const scratchRoot = mkdtempSync(join(tmpdir(), "app-dataset-build-test-"));
  tempDirs.push(scratchRoot);
  const scratchData = join(scratchRoot, "data");
  const scratchOsm = join(scratchData, "osm", "uk");
  mkdirSync(scratchOsm, { recursive: true });

  for (const file of [
    "pint_prices_canonical_enriched.csv",
    "borough_embedded_pint_prices.csv",
    "pub_page_pint_prices.csv",
    "summary.json",
    "pint_price_rereads.jsonl",
    "postcode_coordinate_exceptions.json",
    "postcode_coordinate_quarantine.json",
    // The priced-index exclusion guard (#1463): a hand-curated, name+address
    // denylist build_app_dataset.py reads after id assignment.
    "priced_index_excluded_venues.json",
  ]) {
    cpSync(join(ROOT, "data", file), join(scratchData, file));
  }

  const corrections = join(ROOT, "data", "postcode_coordinate_corrections.json");
  if (existsSync(corrections)) {
    cpSync(corrections, join(scratchData, "postcode_coordinate_corrections.json"));
  } else {
    writeFileSync(
      join(scratchData, "postcode_coordinate_corrections.json"),
      JSON.stringify({ corrections: [] }),
      "utf8",
    );
  }

  cpSync(
    join(ROOT, "data", "osm", "uk", "uk_osm_pubs.json"),
    join(scratchOsm, "uk_osm_pubs.json"),
  );
  return scratchRoot;
}

function runBuilder(scratchRoot: string) {
  return spawnSync("python3", ["-S", BUILD_SCRIPT], {
    cwd: scratchRoot,
    encoding: "utf8",
    timeout: 120_000,
  });
}

afterEach(() => {
  for (const directory of tempDirs.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("build_app_dataset.py postcode-coordinate decisions", () => {
  it(
    "prints and excludes every registered quarantine identity while preserving corrections",
    () => {
      const scratchRoot = setupScratch();
      const result = runBuilder(scratchRoot);

      expect(result.status, result.stderr).toBe(0);
      const rows = parseCsv(
        readFileSync(
          join(scratchRoot, "data", "pint_prices_app_dataset.csv"),
          "utf8",
        ),
      );
      const shippedIds = new Set(rows.map((row) => row.app_price_id));
      const columns = Object.keys(rows[0] ?? {});
      expect(columns).not.toContain("email");
      expect(columns).not.toContain("phone_number");

      for (const quarantine of QUARANTINED_ROWS) {
        expect(
          rows.find((row) =>
            matchesStrictBuildQuarantineIdentity(row, quarantine),
          ),
          `${quarantine.pubName} ${quarantine.postcode} @ ${quarantine.latitude},${quarantine.longitude}`,
        ).toBeUndefined();
        expect(
          shippedIds.has(quarantine.appPriceId),
          quarantine.appPriceId,
        ).toBe(false);
        expect(result.stdout).toContain(
          `[postcode-coordinate quarantine] ${quarantine.appPriceId} ${quarantine.pubName} ${quarantine.postcode}`,
        );
        expect(result.stdout).toContain(quarantine.reason);
      }
      expect(
        result.stdout.match(/\[postcode-coordinate quarantine\]/g),
      ).toHaveLength(QUARANTINED_ROWS.length);

      const sirMichaelRows = rows.filter(
        (row) =>
          row.pub_name === "The Sir Michael Balcon - JD Wetherspoon",
      );
      expect(sirMichaelRows).toHaveLength(10);
      for (const row of sirMichaelRows) {
        expect(row.address).toBe("46-47 The Mall, London W5 3TJ, UK");
        expect(row.latitude).toBe("51.5136177");
        expect(row.longitude).toBe("-0.2988011");
        expect(row.primary_borough).toBe("Ealing");
        expect(row.data_quality_notes).toContain(
          "postcode_coordinate_corrected_from_osm",
        );
      }
    },
    120_000,
  );

  it(
    "fails instead of ignoring a deliberately stale quarantine id",
    () => {
      const scratchRoot = setupScratch();
      const registryPath = join(
        scratchRoot,
        "data",
        "postcode_coordinate_quarantine.json",
      );
      const registry = JSON.parse(readFileSync(registryPath, "utf8"));
      registry.rows[0] = {
        ...registry.rows[0],
        appPriceId: "app_price_999999",
      };
      writeFileSync(registryPath, JSON.stringify(registry), "utf8");

      const result = runBuilder(scratchRoot);

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(
        "app_price_999999 is not in the pre-publication dataset",
      );
    },
    120_000,
  );

  it(
    "refuses a re-read whose extract price has changed, and never lets an older read replace a newer row",
    () => {
      const scratchRoot = setupScratch();
      const rereadsPath = join(scratchRoot, "data", "pint_price_rereads.jsonl");
      const [first, ...rest] = readFileSync(rereadsPath, "utf8").split("\n");
      const stale = { ...JSON.parse(first ?? ""), extractPrice: 99, price: 7.5 };
      writeFileSync(rereadsPath, [JSON.stringify(stale), ...rest].join("\n"), "utf8");

      const result = runBuilder(scratchRoot);

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("the extracts no longer hold");
      expect(existsSync(join(scratchRoot, "data", "pint_prices_app_dataset.csv"))).toBe(false);

      // The extract row, read in July, is newer than this read.
      const read = JSON.parse(first ?? "");
      const older = { ...read, readAt: "2026-06-01T09:00:00+00:00", price: read.extractPrice + 90 };
      writeFileSync(rereadsPath, [JSON.stringify(older), ...rest].join("\n"), "utf8");
      const rebuilt = runBuilder(scratchRoot);

      expect(rebuilt.status, rebuilt.stderr).toBe(0);
      const row = parseCsv(
        readFileSync(join(scratchRoot, "data", "pint_prices_app_dataset.csv"), "utf8").replaceAll("\r\n", "\n"),
      ).find((candidate) => candidate.pub_url === read.pubUrl && candidate.pint_name === read.pint);
      expect(Number(row?.price_gbp)).toBe(read.extractPrice);
      expect(row?.scraped_at_values).toBe("2026-07-03T23:10:47+00:00");
    },
    120_000,
  );

  it(
    "reproduces the committed CSV, and harmless source serialization changes keep it stable",
    () => {
      const scratchRoot = setupScratch();
      const embeddedPath = join(
        scratchRoot,
        "data",
        "borough_embedded_pint_prices.csv",
      );
      const original = readFileSync(embeddedPath, "utf8");
      const mutated = original
        .replace(
          "Arnos Arms,Amstel,5.50,5.5,1,",
          "Arnos Arms,Amstel,£5.50,5.5,1,",
        )
        .replaceAll(
          ",51.6162,,,,-0.132117,Arnos Arms",
          ",51.6162000,,,,-0.1321170,Arnos Arms",
        )
        .replace(
          "PO20 3YA,,,,AUTO_ADDED_PINT,,,,,,,,,,50.8379",
          "PO20 3YA,,,,AUTO_ADDED_PINT,,,,N/A,,,,,,50.8379",
        );
      expect(mutated).not.toBe(original);

      const cleanRoot = setupScratch();
      const cleanResult = runBuilder(cleanRoot);
      expect(cleanResult.status, cleanResult.stderr).toBe(0);
      const clean = readFileSync(join(cleanRoot, "data", "pint_prices_app_dataset.csv"), "utf8");
      expect(
        clean === readFileSync(join(ROOT, "data", "pint_prices_app_dataset.csv"), "utf8"),
        "the committed CSV is not what scripts/build_app_dataset.py builds",
      ).toBe(true);

      writeFileSync(embeddedPath, mutated, "utf8");
      const result = runBuilder(scratchRoot);

      expect(result.status, result.stderr).toBe(0);
      expect(
        readFileSync(
          join(scratchRoot, "data", "pint_prices_app_dataset.csv"),
          "utf8",
        ),
      ).toBe(clean);
    },
    120_000,
  );
});
