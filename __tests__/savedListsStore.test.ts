import { beforeEach, describe, expect, it } from "vitest";

// Custom saved-lists registry (story 33). FORCE the in-memory path (clear Supabase
// env) so these run offline everywhere, and reset the registry between cases.
import {
  __resetMemorySavedLists,
  savedListsStore,
} from "@/lib/savedPubsStore";

beforeEach(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  __resetMemorySavedLists();
});

describe("createList / listCustom", () => {
  it("partitions custom lists by handle", async () => {
    const store = savedListsStore();
    await store.createList("ken", "Ken's Locals");
    expect(await store.listCustom("ken")).toContain("Ken's Locals");
    expect(await store.listCustom("sam")).toHaveLength(0);
  });
});
