import { describe, expect, it, vi } from "vitest";
import { acceptMapVenue } from "@/lib/mapAcceptance";
import { readPlanningIntent } from "@/lib/planningIntent";
import { readPlanDraftEnvelope, writePlanDraftEnvelope } from "@/lib/planDraft";
import { planComposerVenueIndexPath } from "@/components/plan/PlanComposer";

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

export function registerPlanComposerMapArrivalTests(input: {
  mountComposer: () => Promise<void>;
  fetchMock: () => ReturnType<typeof vi.fn<typeof fetch>>;
}) {
  function saveDraft(entryMode: "manual" | "wizard" = "manual") {
    writePlanDraftEnvelope({
      title: "Friday Plan",
      creatorName: "K",
      startTime: "2027-01-08T18:00:00.000Z",
      conciergeQuery: "",
      cityId: "london",
      entryMode,
      stops: [
        { key: 1, venueId: "pub-a", venueName: "Pub A" },
        { key: 2, venueId: "pub-b", venueName: "Pub B" },
      ],
    }, "manual", sessionStorage);
  }

  async function mapArrival(pubId: string) {
    expect(acceptMapVenue({ cityId: "london", acceptedVenueId: pubId }, { storage: sessionStorage }).accepted).toBe(true);
    const venueIndex = planComposerVenueIndexPath("london");
    input.fetchMock().mockImplementation(async (request) => new Response(JSON.stringify(requestUrl(request) === venueIndex
      ? [
          { id: "pub-a", name: "Pub A" },
          { id: "pub-b", name: "Pub B" },
          { id: "pub-c", name: "Pub C" },
        ] : []), { status: 200, headers: { "content-type": "application/json" } }));
    window.history.replaceState({}, "", "/plan?build=1");
    await input.mountComposer();
    await vi.waitFor(() => expect(readPlanDraftEnvelope(sessionStorage)?.draft.stops.some((stop) => stop.venueId === pubId)).toBe(true));
  }

  describe("map arrival in the Plan builder", () => {
    it("appends a pending map pub to a saved manual draft and consumes the intent", async () => {
      saveDraft();
      await mapArrival("pub-c");

      expect(readPlanDraftEnvelope(sessionStorage)?.draft.stops.map((stop) => stop.venueId)).toEqual(["pub-a", "pub-b", "pub-c"]);
      expect(readPlanningIntent({ storage: sessionStorage })).toBeNull();
      await vi.waitFor(() => expect(document.querySelectorAll(".planStop__name")).toHaveLength(3));
      expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent?.trim())).toEqual(["Pub A", "Pub B", "Pub C"]);
      await vi.waitFor(() => expect(readPlanDraftEnvelope(sessionStorage)?.draft.stops.map((stop) => stop.venueName)).toEqual(["Pub A", "Pub B", "Pub C"]));
    });

    it("does not duplicate a pub that is already in the draft", async () => {
      saveDraft();
      await mapArrival("pub-b");

      expect(readPlanDraftEnvelope(sessionStorage)?.draft.stops.map((stop) => stop.venueId)).toEqual(["pub-a", "pub-b"]);
    });

    it("keeps a recovered guided draft in wizard mode", async () => {
      saveDraft("wizard");
      await mapArrival("pub-c");

      expect(readPlanDraftEnvelope(sessionStorage)?.draft.entryMode).toBe("wizard");
    });

  });
}
