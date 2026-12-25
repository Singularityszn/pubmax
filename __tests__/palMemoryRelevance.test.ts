import { describe, expect, it } from "vitest";

import { PAL_RECALL_MEMORY_LIMIT, selectPalMemoriesForAsk } from "@/lib/palMemoryRelevance";
import type { PubPalMemoryKind } from "@/lib/pubPal";

type Memory = { kind: PubPalMemoryKind; value: string };

// A person who has confirmed eleven things: fewer than one turn carries.
const ELEVEN: Memory[] = [
  { kind: "venue_preference", value: "Prefers pubs with food till late" },
  { kind: "atmosphere_preference", value: "Likes a pub quiz on Tuesdays" },
  { kind: "night_outcome", value: "Had a great birthday at The Lamb" },
  { kind: "transport_preference", value: "Cycles everywhere" },
  { kind: "accessibility_preference", value: "Brings a guide dog" },
  { kind: "drink_preference", value: "Drinks cask bitter" },
  { kind: "venue_preference", value: "Likes a proper beer garden" },
  { kind: "atmosphere_preference", value: "Cannot stand sports on the telly" },
  { kind: "drink_preference", value: "Allergic to sulphites, so no wine" },
  { kind: "venue_preference", value: "Loves a pub with a fireplace" },
  { kind: "transport_preference", value: "Gets the Northern line home" },
];

// Newest first, as recall hands them over: more than one turn carries, with
// the ones an ask is about at the old end.

const values = (memories: Memory[]) => memories.map((memory) => memory.value);

describe("selectPalMemoriesForAsk", () => {
  it("never drops an access need or a correction, however many memories outrank them", () => {
    const stouts = Array.from({ length: PAL_RECALL_MEMORY_LIMIT + 5 }, (_, index) => ({
      kind: "drink_preference" as const,
      value: `Likes stout number ${index}`,
    }));
    const chosen = values(
      selectPalMemoriesForAsk([...stouts, { kind: "correction", value: "I moved from Hackney to Brixton" }, ...ELEVEN], "What stout should I drink?"),
    );
    expect(chosen).toHaveLength(PAL_RECALL_MEMORY_LIMIT);
    expect(chosen.slice(0, 2)).toEqual(["I moved from Hackney to Brixton", "Brings a guide dog"]);
  });
});
