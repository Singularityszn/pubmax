import { describe, expect, it } from "vitest";

import { toolFindDesk } from "@/lib/ask/conciergeTools.server";
import { COFFEE_AREAS } from "@/lib/groupChatIdeas";
import { loadLondonDeskPack } from "@/lib/ask/deskVenues.server";
import type { AskToolContext } from "@/lib/ask/toolContract";
import { palChatResultFromBody } from "@/lib/palChatClient";

const context: AskToolContext = {
  cityId: "london",
  query: "Find coworking spaces around Shoreditch",
  skipModel: true,
};

describe("Pub Pal London work spot search", () => {
  it("uses real work finder actions and keeps work spot IDs out of pub detail", async () => {
    const result = await toolFindDesk({ area: "Shoreditch" }, context);
    const card = result.cards[0];

    expect(card?.venueId).toBe("");
    expect(card?.place).toBeTruthy();
    expect(card?.workSpot?.finderHref).toBe("/near?mode=desk&patch=shoreditch");
    expect(card?.workSpot?.directionsHref).toContain("travelmode=walking");
    expect(result.proposals).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "open_venue" })]),
    );

    const response = palChatResultFromBody({
      answer: result.answerHint,
      cards: result.cards,
      proposals: result.proposals,
      status: "ready",
    });
    expect(response.status).toBe("answered");
    if (response.status === "answered") {
      if (!card?.workSpot) throw new Error("Expected a grounded work spot card");
      expect(response.cards[0]?.workSpot?.finderHref).toBe(card.workSpot.finderHref);
    }
  });

  it("uses an exact station for a coffee walk and never rounds an unknown place to it", async () => {
    const coffee = (area: string) => toolFindDesk({ area, kindFilter: "cafe" }, {
      ...context, query: `Where can we walk for coffee near ${area}?`,
    });
    const answer = await coffee("Blackfriars");
    expect(answer.cards.length).toBeGreaterThan(0);
    expect(answer.cards.every(card => card.workSpot?.kind === "cafe" && card.price === null)).toBe(true);
    expect((await coffee("Blackfriars Somewhere Else")).cards).toEqual([]);
    for (const area of COFFEE_AREAS) expect((await coffee(area)).cards.length, area).toBeGreaterThan(0);
  });

  it("warns when it does not know which places have Wi-Fi", async () => {
    const result = await toolFindDesk({ area: "Clapham" }, { ...context, query: "Work spots with wifi in Clapham" });
    expect(result.cards.some((card) => card.workSpot?.amenityLines.includes("Wi-Fi not known"))).toBe(true);
    expect(result.answerHint).toContain("We don't know if some of these have Wi-Fi.");
  });

  it("keeps verified access caveats for a London work spot from the shared parser", async () => {
    const loaded = await loadLondonDeskPack();
    const secondHome = loaded.venues.find((venue) => venue.id === "venue-osm-w217340531");

    expect(loaded.status).toBe("ready");
    expect(secondHome?.address).toBe("68-80, Hanbury Street, London");
    expect(secondHome?.verifiedWorkAccess).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          statement: "Day pass: from £25 per person, plus VAT. Final cost not stated.",
          sourceName: "Second Home",
        }),
        expect.objectContaining({
          statement: "Day pass access ends at 6pm. Start time not stated.",
          sourceName: "Second Home",
        }),
      ]),
    );
  });
});
