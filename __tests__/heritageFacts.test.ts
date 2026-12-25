import { describe, expect, it } from "vitest";

import { sanitizeHeritageFacts } from "@/lib/heritageFacts";

describe("sanitizeHeritageFacts", () => {
  it("keeps cited harvest web lore and drops uncited or http web lore", () => {
    const facts = sanitizeHeritageFacts([
      {
        source: "web",
        fact: "The Red Lion in Clapham has stood on the common since the eighteenth century.",
        sourceRef: "https://history.example/red-lion-clapham",
      },
      { source: "web", fact: "Uncited harvest sentence." },
      {
        source: "web",
        fact: "Http citation is not enough.",
        sourceRef: "http://history.example/red-lion",
      },
    ]);
    expect(facts).toEqual([
      {
        source: "web",
        fact: "The Red Lion in Clapham has stood on the common since the eighteenth century.",
        sourceRef: "https://history.example/red-lion-clapham",
      },
    ]);
  });
});
