import { describe, expect, it } from "vitest";

import { palUsualLines, toggleAskLine } from "@/lib/palNightAsk";
import type { PubPalMemory } from "@/lib/pubPal";

const memory = (patch: Partial<PubPalMemory>): PubPalMemory => ({
  id: "m", palId: "p", kind: "drink_preference", value: "Prefers stout", provenance: "user_confirmed", createdAt: "", updatedAt: "", ...patch,
});

describe("the night ask", () => {
  it("offers only preferences the person confirmed", () => {
    const lines = palUsualLines([
      memory({ id: "kept" }),
      memory({ id: "corrected", provenance: "user_correction", value: "No step-free fuss?" }),
      memory({ id: "inferred", provenance: "completed_plan" }),
      memory({ id: "past-night", kind: "night_outcome" }),
    ]);
    expect(lines.map((line) => line.id)).toEqual(["kept", "corrected"]);
    expect(lines[0]!.line).toBe("Prefers stout.");
  });

  it("adds a line to the person's own words, takes it back out, and never cuts a long ask", () => {
    const added = toggleAskLine("Soho, 8pm", "Prefers stout.")!;
    expect(added).toBe("Soho, 8pm. Prefers stout.");
    expect(toggleAskLine(added, "Prefers stout.")).toBe("Soho, 8pm.");
    expect(toggleAskLine("x".repeat(495), "Prefers stout.")).toBeNull();
  });
});
