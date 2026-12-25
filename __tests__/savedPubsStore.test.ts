import { beforeEach, describe, expect, it } from "vitest";

import { getVenueIndex } from "@/lib/venueIndex";
import {
  __resetMemorySavedPubs,
  memorySavedPubsStore,
  savedPubsStore,
  type ListType,
  type SavedPubsStore,
} from "@/lib/savedPubsStore";
import { defined } from "@/__tests__/helpers/defined";

async function toggledRows(
  store: Pick<SavedPubsStore, "toggleSaved">,
  input: Parameters<SavedPubsStore["toggleSaved"]>[0],
) {
  const read = await store.toggleSaved(input);
  if (read.status !== "ready") throw new Error("The toggle was unavailable.");
  return read.rows;
}

// FORCE the in-memory path. On Vercel, vitest runs with the project's env set —
// if SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are present, savedPubsStore() would
// select the Supabase store and every case here would hit the network (and fail
// only in CI). Clearing them in beforeEach pins the store to memory everywhere,
// which is exactly what these unit cases exercise. Also reset the memory
// partitions so cases don't leak state into each other.
beforeEach(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  __resetMemorySavedPubs();
});

// A real venue id from the bundled dataset, so the DTO enrichment resolves a real
// pub NAME (not the friendly fallback). Resolved lazily inside the case.
async function aRealVenue(): Promise<{ id: string; name: string }> {
  const index = await getVenueIndex();
  const first = [...index.values()][0];
  if (!first) throw new Error("venue index is empty — dataset missing?");
  return { id: first.id, name: first.name };
}

describe("savedPubsStore() — seam selection", () => {

  it("reads saved pubs for several handles in one keyed result", async () => {
    const { id } = await aRealVenue();
    await memorySavedPubsStore.toggleSaved({
      handle: "alice",
      venueId: id,
      listType: "Historic",
    });

    const result = await memorySavedPubsStore.readSavedByHandles({
      handles: ["ALICE", "bob", "nobody"],
    });

    expect([...result.keys()]).toEqual(["alice", "bob", "nobody"]);
    expect(result.get("alice")).toMatchObject({
      status: "ready",
      rows: [{ venueId: id, listType: "Historic" }],
    });
    expect(result.get("bob")).toEqual({ status: "ready", rows: [] });
    expect(result.get("nobody")).toEqual({ status: "ready", rows: [] });
  });
});

describe("memory store — round-trip (add → list → remove)", () => {
  it("adds a save, lists it, then a second toggle removes it", async () => {
    const store = savedPubsStore();
    const { id } = await aRealVenue();
    const listType: ListType = "Want to Visit";

    // add
    const afterAdd = await toggledRows(store, { handle: "ken", venueId: id, listType });
    expect(afterAdd).toHaveLength(1);
    expect(defined(afterAdd[0]).venueId).toBe(id);
    expect(defined(afterAdd[0]).listType).toBe(listType);

    // list reads it back
    const listed = await store.listSaved({ handle: "ken" });
    expect(listed).toHaveLength(1);
    expect(defined(listed[0]).venueId).toBe(id);

    // toggle again removes it
    const afterRemove = await toggledRows(store, { handle: "ken", venueId: id, listType });
    expect(afterRemove).toHaveLength(0);
    expect(await store.listSaved({ handle: "ken" })).toHaveLength(0);
  });

  it("strips angle brackets from a note (no inline HTML stored)", async () => {
    const store = savedPubsStore();
    const { id } = await aRealVenue();
    const saved = await toggledRows(store, {
      handle: "ken",
      venueId: id,
      listType: "Historic",
      note: "great <script>alert(1)</script> boozer",
    });
    // Only the angle brackets are removed (mirrors lib/pintDrops clean()); the
    // point is no `<` / `>` survive to be interpreted as markup downstream.
    expect(defined(saved[0]).note).not.toContain("<");
    expect(defined(saved[0]).note).not.toContain(">");
  });
});

describe("uniqueness on (owner, venue, list)", () => {

  it("allows the same venue under different lists", async () => {
    const store = savedPubsStore();
    const { id } = await aRealVenue();
    await toggledRows(store, { handle: "ken", venueId: id, listType: "Want to Visit" });
    const after = await toggledRows(store, { handle: "ken", venueId: id, listType: "Cheap Pint" });
    expect(after).toHaveLength(2);
    expect(new Set(after.map((s) => s.listType))).toEqual(new Set(["Want to Visit", "Cheap Pint"]));
  });

  it("partitions saves by owner — one handle can't see another's", async () => {
    const store = savedPubsStore();
    const { id } = await aRealVenue();
    await toggledRows(store, { handle: "ken", venueId: id, listType: "Historic" });
    expect(await store.listSaved({ handle: "ken" })).toHaveLength(1);
    expect(await store.listSaved({ handle: "someone_else" })).toHaveLength(0);
  });
});
