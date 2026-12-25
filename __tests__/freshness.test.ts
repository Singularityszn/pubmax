import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  evaluateDataset,
  evaluateRegistry,
  hasBreach,
  resolveStamp,
  resolveStoreStamp,
  type FreshnessDataset,
  type FreshnessRegistry,
  type StoreRead,
} from "@/lib/freshness";
import { readFreshnessArtifact, resolveDatasetStamp } from "@/lib/freshnessArtifact";

const NOW = new Date("2026-07-18T12:00:00Z");

function dataset(overrides: Partial<FreshnessDataset> = {}): FreshnessDataset {
  return {
    id: "sample",
    label: "Sample",
    class: "cron",
    artifact: "public/data/sample.json",
    stamp: { kind: "field", pointer: "generatedAt" },
    cadence: "daily",
    stalenessBudgetHours: 48,
    refreshWorkflow: "Sample refresh",
    gate: "none",
    ...overrides,
  };
}

describe("resolveStoreStamp — the durable-store four-way read, never fresh or stale when unmeasurable", () => {
  const spec = { kind: "store", feedKey: "price_update_retrieval" } as const;

  it("never merges unreachable/unconfigured/empty into fresh or stale: observedAt is always null", () => {
    const unmeasurable: StoreRead[] = [
      { kind: "unconfigured" },
      { kind: "unreachable", error: "network down" },
      { kind: "empty" },
    ];
    for (const read of unmeasurable) {
      expect(resolveStoreStamp(spec, read).observedAt).toBeNull();
    }
  });
});

describe("readFreshnessArtifact + resolveStamp — real files on disk", () => {
  let dir: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "freshness-artifact-"));
    writeFileSync(join(dir, "resolves.json"), JSON.stringify({ generatedAt: "2026-07-17T09:00:00Z" }));
    writeFileSync(join(dir, "no-stamp.json"), JSON.stringify({ rows: [] }));
    writeFileSync(join(dir, "broken.json"), "{ not json");
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const spec = { kind: "field", pointer: "generatedAt" } as const;

  it("computes a genuine age for an artifact whose timestamp resolves", () => {
    const { observedAt, reason } = resolveStamp(spec, readFreshnessArtifact(dir, "resolves.json"));
    expect(reason).toBeNull();
    const r = evaluateDataset(dataset(), observedAt, NOW, reason);
    expect(r.status).toBe("fresh");
    expect(r.ageHours).toBe(27);
  });

  it("reports unknown, never fresh, for an artifact that is not on disk", () => {
    const { observedAt, reason } = resolveStamp(spec, readFreshnessArtifact(dir, "absent.json"));
    const r = evaluateDataset(dataset(), observedAt, NOW, reason);
    expect(r.status).toBe("unknown");
    expect(r.ageHours).toBeNull();
    expect(r.detail).toContain("absent.json");
  });
});

// A row pack is the ONE dataset a reader opens without a field stamp, because
// its rows are the finding. The `pack: true` opt-in is what makes that read
// happen, and lib/freshnessTracing.mjs is what makes the file reach the
// function; a pack read is never widened to the rest of the registry.
describe("a declared row pack", () => {
  function countingRead() {
    const opened: (string | null)[] = [];
    const read = (_root: string, relPath: string | null) => {
      opened.push(relPath);
      return relPath === null
        ? ({ kind: "absent" } as const)
        : ({ kind: "missing", path: relPath } as const);
    };
    return { opened, read };
  }

  const historicPack = {
    id: "historic_pubs",
    label: "Historic pubs index",
    class: "episodic" as const,
    artifact: "public/data/historic_pubs.json",
    pack: true,
    stamp: { kind: "literal" as const, value: "2026-07-18T00:00:00Z" },
    stalenessBudgetHours: 2160,
  };

  it.each([
    ["empty", [] as unknown, "empty (0 rows)"],
    ["not an array", {} as unknown, "does not hold a row array"],
  ])("refuses the stamp when the pack is %s", (_label, json, expected) => {
    const read = (_root: string, relPath: string | null) =>
      ({ kind: "ok", path: relPath ?? "", json }) as const;
    const resolution = resolveDatasetStamp("/root", dataset(historicPack), read);
    expect(resolution.observedAt).toBeNull();
    expect(resolution.reason).toContain(expected);
  });

  // A pack that names no artifact is a registry mistake, and the two readers
  // used to answer it differently: the app short-circuited on the missing path
  // and reported the literal stamp FRESH forever while the CLI gate failed the
  // build. They now agree, and they agree on the safe answer.
  it("refuses the stamp for a pack that declares no artifact at all", () => {
    const { opened, read } = countingRead();
    const resolution = resolveDatasetStamp(
      "/root",
      dataset({ ...historicPack, artifact: null }),
      read,
    );
    expect(opened).toEqual([]);
    expect(resolution.observedAt).toBeNull();
    expect(resolution.reason).toContain("no artifact to read it from");
  });

  it("refuses the stamp when the pack never reached the deployed function", () => {
    const { read } = countingRead();
    const resolution = resolveDatasetStamp("/root", dataset(historicPack), read);
    expect(resolution.observedAt).toBeNull();
    expect(resolution.reason).toContain("not present at runtime");
  });
});

describe("evaluateDataset — status + budget math", () => {
  it("flips to stale just past the budget", () => {
    // 48.1h old.
    const r = evaluateDataset(dataset(), "2026-07-16T11:54:00Z", NOW);
    expect(r.status).toBe("stale");
  });

  it("will not call an unobserved live dataset healthy", () => {
    // A live lane nobody observed is `unmeasured`, never `live`: `live` used to
    // be answered unconditionally, which is a health claim about an upstream
    // API this spine has never spoken to (finding F12).
    const r = evaluateDataset(dataset({ class: "live", artifact: null, stamp: null }), null, NOW);
    expect(r.status).toBe("unmeasured");
    expect(r.ageHours).toBeNull();
  });
});

describe("evaluateDataset - a user-cadence feed ages the same way", () => {
  // The Pint Index grows as saved prices arrive, so a quiet
  // stretch leaves it describing the last night anybody logged. It sat 1,211
  // hours old inside this same 2,160h budget and read "fresh".
  const userCadence = (overrides: Partial<FreshnessDataset> = {}) =>
    dataset({ class: "user-cadence", stalenessBudgetHours: 2160, ...overrides });

  const daysBefore = (days: number) =>
    new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000).toISOString();

  it("keeps stale ahead of snapshot once the budget is breached", () => {
    const r = evaluateDataset(
      userCadence({ stalenessBudgetHours: 48 }),
      daysBefore(31),
      NOW,
    );
    expect(r.status).toBe("stale");
    expect(hasBreach([r])).toBe(true);
  });
});

describe("evaluateRegistry + hasBreach", () => {
  const registry: FreshnessRegistry = {
    version: 1,
    datasets: [
      dataset({ id: "fresh-one" }),
      dataset({ id: "stale-one" }),
      dataset({ id: "live-one", class: "live", artifact: null, stamp: null }),
    ],
  };

  const stamps: Record<string, string | null> = {
    "fresh-one": "2026-07-18T00:00:00Z",
    "stale-one": "2026-07-10T00:00:00Z",
    "live-one": null,
  };

  it("detects a breach when any dataset is stale or unknown", () => {
    const results = evaluateRegistry(
      registry,
      (d) => ({ observedAt: stamps[d.id] ?? null, reason: null }),
      NOW,
    );
    expect(hasBreach(results)).toBe(true);
  });
});

describe("data/freshness_registry.json integrity", () => {
  const root = join(__dirname, "..");
  const registry = JSON.parse(
    readFileSync(join(root, "data", "freshness_registry.json"), "utf8"),
  ) as FreshnessRegistry;

  it("applies the neglect budget when the Pint Index has prices", () => {
    const snapshot = JSON.parse(
      readFileSync(join(root, "public/data/pint_index_snapshot.json"), "utf8"),
    ) as { status?: string; observations?: unknown[]; generatedAt?: string };
    const entry = registry.datasets.find((row) => row.id === "pint_index_snapshot");
    expect(entry?.artifact).toBe("public/data/pint_index_snapshot.json");
    expect(entry).toBeDefined();
    if (snapshot.status === "empty" && (snapshot.observations?.length ?? 0) === 0) {
      expect(entry).toMatchObject({
        class: "snapshot",
        stalenessBudgetHours: null,
      });
      const aged = evaluateDataset(
        entry!,
        snapshot.generatedAt ?? null,
        new Date("2026-10-14T00:00:00.000Z"),
      );
      expect(aged.status).toBe("snapshot");
      return;
    }
    expect(entry).toMatchObject({
      class: "user-cadence",
      stalenessBudgetHours: 2160,
    });
  });
});
