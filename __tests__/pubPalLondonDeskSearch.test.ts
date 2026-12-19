import { describe, expect, it } from "vitest";

import { toolFindDesk } from "@/lib/ask/conciergeTools.server";
import { loadLondonDeskPack } from "@/lib/ask/deskVenues.server";
import type { AskToolContext } from "@/lib/ask/toolContract";
import { palChatResultFromBody } from "@/lib/palChatClient";

const context: AskToolContext = {
  cityId: "london",
  query: "Find coworking spaces around Shoreditch",
  skipModel: true,
};

describe("Pub Pal London work spot search", () => {
  it("uses area coordinates when a work spot address omits the area name", async () => {
    const result = await toolFindDesk(
      { area: "Shoreditch", kindFilter: "coworking" },
      context,
    );

    expect(result.cards.map((card) => card.title)).toEqual(
      expect.arrayContaining(["Work.Life"]),
    );
    expect(result.cards.every((card) => card.workSpot?.kind === "coworking")).toBe(true);
    expect(result.cards.some((card) => card.place.includes("Shoreditch"))).toBe(false);
    const workLife = result.cards.find((card) => card.title === "Work.Life");
    expect(workLife?.workSpot?.verifiedWorkAccess).toEqual(
      expect.arrayContaining([expect.objectContaining({ topic: "wifi" })]),
    );
    expect(workLife?.workSpot?.amenityLines).not.toContain("Wi-Fi not stated");
  });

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

  it("returns nearby London work spots without promising Wi-Fi the pack does not state", async () => {
    const result = await toolFindDesk(
      { area: "Angel" },
      { ...context, query: "Somewhere to work with wifi in Angel" },
    );

    expect(result.cards.length).toBeGreaterThan(0);
    expect(result.answerHint).toMatch(/^Somewhere to sit around [^.]+\. Wi-Fi is not stated for some places\. Check each card\.$/);
    for (const card of result.cards) {
      const workSpot = card.workSpot;
      expect(workSpot).toBeTruthy();
      expect(workSpot?.amenityLines).not.toEqual(
        expect.arrayContaining(["Wi-Fi listed", "Wi-Fi not stated"]),
      );
      if (workSpot?.verifiedWorkAccess.some((fact) => fact.topic === "wifi")) {
        expect(workSpot.amenityLines).not.toContain("Wi-Fi not stated");
      }
    }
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
