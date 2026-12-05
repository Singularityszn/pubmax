import { describe, expect, it } from "vitest";

import { autoLabels, LABELS, revisionChanged, labelChanges, sizeLabel } from "@/scripts/ci/pr-labels.mjs";

describe("PR size labels", () => {
  it("skips backfill when the PR head or base changes", () => {
    const before = { head: "old-sha", base: "main" };
    expect(revisionChanged(before, { head: "new-sha", base: "main" })).toBe(true);
    expect(revisionChanged(before, { head: "old-sha", base: "release" })).toBe(true);
    expect(revisionChanged(before, { head: "old-sha", base: "main" })).toBe(false);
  });
  it.each([
    [0, "size:XS"], [9, "size:XS"], [10, "size:S"], [29, "size:S"], [30, "size:M"], [99, "size:M"],
    [100, "size:L"], [499, "size:L"], [500, "size:XL"], [999, "size:XL"], [1000, "size:XXL"], [250_000, "size:XXL"],
  ])("puts %i changed lines in %s", (lines, label) => {
    expect(sizeLabel(lines)).toBe(label);
  });

  it("counts additions and deletions including generated data", () => {
    expect(autoLabels([{ filename: "public/data/bundle.json", additions: 1000, deletions: 0 }]))
      .toEqual(["size:XXL", "data"]);
    expect(autoLabels([
      { filename: "lib/prices.ts", additions: 20, deletions: 15 },
      { filename: "public/data/uk_prices/bundle.json", additions: 90_000, deletions: 80_000 },
      { filename: "data/uk_prices/site_harvest.jsonl", additions: 4_000, deletions: 0 },
      { filename: "data/cities/bath/osm_pubs.json", additions: 3_000, deletions: 10 },
      { filename: "data/generated/venue_details.jsonl", additions: 7_000, deletions: 7_000 },
    ])).toEqual(["size:XXL", "data"]);
  });

  it("includes the required manual labels in the sync catalogue", () => {
    const names = LABELS.map(({ name }) => name);
    expect(names).toEqual(expect.arrayContaining([
      "vouch:trusted", "pr:needs-julius", "takeover:blocked", "takeover:in-progress",
      "takeover:needs-julius", "takeover:ready", "via-triage:would-merge", "preview:web", "📱 Native Change",
    ]));
  });

  it("keeps hand-written data in the size and marks a migration", () => {
    expect(autoLabels([
      { filename: "data/famous_venues/index.json", additions: 600, deletions: 0 },
      { filename: "supabase/migrations/20261205000000_add_table.sql", additions: 40, deletions: 0 },
    ])).toEqual(["size:XL", "migration"]);
  });

  it("replaces a stale size and drops automatic labels that no longer apply", () => {
    expect(labelChanges(["size:XXL", "data", "migration", "pr:ready", "prices"], ["size:S"])).toEqual({
      add: ["size:S"],
      remove: ["size:XXL", "data", "migration"],
    });
    expect(labelChanges(["size:S", "data"], ["size:S", "data"])).toEqual({ add: [], remove: [] });
  });
});
