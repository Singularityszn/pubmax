import { describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { cleanNightContext } from "@/lib/nightPlanning";
import { acceptMapVenue } from "@/lib/mapAcceptance";
import { readComposerAcceptanceRecords } from "@/lib/planComposerHandoff";
import { readPlanningIntent } from "@/lib/planningIntent";
import { readPlanDraftEnvelope, writePlanDraftEnvelope } from "@/lib/planDraft";
import { resolvePlanManualArrival } from "@/lib/planManualArrival";
import { planComposerVenueIndexPath } from "@/components/plan/PlanComposer";
import PlanManualArrivalNotice from "@/components/plan/PlanManualArrivalNotice";

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

export function registerPlanComposerMapArrivalTests(input: {
  mountComposer: () => Promise<void>;
  unmountComposer: () => Promise<void>;
  fetchMock: () => ReturnType<typeof vi.fn<typeof fetch>>;
}) {
  function saveDraft(entryMode: "manual" | "wizard" = "manual", anchored = false) {
    writePlanDraftEnvelope({
      title: "Friday Plan",
      creatorName: "K",
      startTime: "2027-01-08T18:00:00.000Z",
      conciergeQuery: "",
      cityId: "london",
      entryMode,
      ...(anchored ? { acceptedAnchor: { venueId: "pub-a", source: "map-search" as const, cityId: "london" as const, acceptedArea: null, startsAt: null, expiresAt: new Date(Date.now() + 3600000).toISOString() } } : {}),
      stops: [
        { key: 1, venueId: "pub-a", venueName: "Pub A" },
        { key: 2, venueId: "pub-b", venueName: "Pub B" },
      ],
    }, "manual", sessionStorage, Date.now() - 1000);
  }

  async function mapArrival(pubId: string, drinkCategory?: "coffee" | "alcohol-free") {
    expect(acceptMapVenue({ cityId: "london", acceptedVenueId: pubId, drinkCategory }, { storage: sessionStorage }).accepted).toBe(true);
    const venueIndex = planComposerVenueIndexPath("london");
    input.fetchMock().mockImplementation(async (request) => new Response(JSON.stringify(requestUrl(request) === venueIndex
      ? [
          { id: "pub-a", name: "Pub A", lat: 51.5128467, lng: -0.1212167 },
          { id: "pub-b", name: "Pub B" },
          { id: "pub-c", name: "Pub C" },
        ] : []), { status: 200, headers: { "content-type": "application/json" } }));
    window.history.replaceState({}, "", "/plan?build=1");
    await input.mountComposer();
    await vi.waitFor(() => expect(readPlanDraftEnvelope(sessionStorage)?.draft.stops.some((stop) => stop.venueId === pubId)).toBe(true));
  }

  describe("map arrival in the Plan builder", () => {
    it("opens a national map pub in the manual builder and saves the resolved name", async () => {
      const pub = { id: "venue-ie-w294962764", name: "The Temple Bar", kind: "pub", lat: 53.34546, lng: -6.26407, address: "Temple Bar, Dublin", curatedVenueId: "" };
      expect(acceptMapVenue({ cityId: "london", acceptedVenueId: pub.id }, { storage: sessionStorage }).accepted).toBe(true);
      input.fetchMock().mockImplementation(async (request) => {
        const url = requestUrl(request);
        if (url === "/api/uk-base/" + pub.id) return Response.json({ pub: { ...pub, listedPint: [863, "2026-12-01"] } });
        if (url === "/api/near-price-trust?logged=1") return Response.json({
          status: "ready", collectedAt: "2026-12-23", results: [
            { venueId: pub.id, price: 6.20, confirmed: true, publisher: "Pub", observedAt: "2026-12-22" },
          ],
        });
        return Response.json([]);
      });
      window.history.replaceState({}, "", "/plan?build=1");
      await input.mountComposer();
      await vi.waitFor(() => expect(readPlanDraftEnvelope(sessionStorage)?.draft.stops[0]?.venueName).toBe(pub.name));
      expect(document.body.textContent).toContain(pub.name);
      expect(document.querySelector(".planStop__surface")?.textContent).toContain("€6.20");
      expect(document.body.textContent).not.toContain("€8.63");
      expect(document.body.textContent).not.toContain("Soho");
      expect(input.fetchMock().mock.calls.some(([url]) => requestUrl(url) === planComposerVenueIndexPath("london"))).toBe(false);
    });

    it.each([
      ["coffee", { drinkCategory: "coffee", zeroProof: false }],
      ["alcohol-free", { drinkCategory: null, zeroProof: true }],
    ] as const)("keeps the map's %s choice in a new Plan", async (drink, expected) => {
      await mapArrival("pub-a", drink);
      expect(readPlanDraftEnvelope(sessionStorage)?.draft.explicitNightContext).toMatchObject(expected);
      expect(readPlanningIntent({ storage: sessionStorage })).toBeNull();
      const find = Array.from(document.querySelectorAll("button")).find((button) => button.textContent === "Build a crawl from this pub");
      expect(find).toBeDefined();
      await act(async () => find!.click());
      const generation = input.fetchMock().mock.calls.find(([url]) => requestUrl(url) === "/api/plans/generate");
      expect(JSON.parse(String(generation?.[1]?.body)).context).toMatchObject(expected);
    });

    it("keeps a replacement order in the draft when finding pubs fails", async () => {
      await mapArrival("pub-a", "coffee");
      const field = Array.from(document.querySelectorAll("label"))
        .find((label) => label.textContent === "Describe your night")!.querySelector("input")!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "We want wine");
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      input.fetchMock().mockResolvedValueOnce(Response.json({ error: "Could not build a route" }, { status: 503 }));
      const find = Array.from(document.querySelectorAll("button")).find((button) => button.textContent === "Build a crawl from this pub");
      await act(async () => find!.click());
      expect(document.body.textContent).toContain("Could not build a route");
      expect(readPlanDraftEnvelope(sessionStorage)?.draft.explicitNightContext?.drinkCategory).toBe("wine");
    });

    it("saves the drink when the host picks the pubs without choosing an area", async () => {
      await mapArrival("pub-a", "coffee");
      const pick = Array.from(document.querySelectorAll("button")).find((button) => button.textContent === "Pick your own pubs");
      await act(async () => pick!.click());
      await act(async () => document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit());
      const saved = input.fetchMock().mock.calls.find(([url]) => requestUrl(url) === "/api/plans");
      const body = JSON.parse(String(saved?.[1]?.body));
      expect(cleanNightContext(body.context)).toMatchObject({ drinkCategory: "coffee", nightArea: null });
      expect(cleanNightContext({ ...body.context, nightArea: "unknown-area" })).toBeNull();
    });

    it("submits the draft while the rejected arrival notice is visible", async () => {
      saveDraft("manual", true);
      expect(acceptMapVenue({ cityId: "manchester", acceptedVenueId: "venue-mcr-1xpt8oe" }, { storage: sessionStorage }).accepted).toBe(true);
      window.history.replaceState({}, "", "/plan?build=1");
      await input.mountComposer();
      expect(document.body.textContent).toContain("a different city, so it wasn’t added");
      const time = document.querySelector<HTMLInputElement>("#plan-time")!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(time, new Date(Date.now() + 86400000).toISOString().slice(0, 16));
        time.dispatchEvent(new Event("input", { bubbles: true }));
        document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit();
      });
      await vi.waitFor(() => expect(input.fetchMock().mock.calls.some(([url, init]) => requestUrl(url) === "/api/plans" && init?.method === "POST")).toBe(true));
    });
    it("does not consume an arrival when another tab changed the draft", async () => {
      saveDraft("manual", true);
      expect(acceptMapVenue({ cityId: "manchester", acceptedVenueId: "venue-mcr-1xpt8oe" }, { storage: sessionStorage }).accepted).toBe(true);
      const intent = readPlanningIntent({ storage: sessionStorage })!;
      const arrival = resolvePlanManualArrival({ requested: true, planningIntent: intent, recoveredDraft: readPlanDraftEnvelope(sessionStorage)!.draft, handoff: null });
      const owner = { current: { identity: null, ...readComposerAcceptanceRecords() } };
      localStorage.setItem("pubmax:plan-intake:v1", "newer draft");
      const host = document.createElement("div");
      const root = createRoot(host);
      await act(async () => root.render(<PlanManualArrivalNotice arrival={arrival} owner={owner}>{null}</PlanManualArrivalNotice>));
      expect(readPlanningIntent({ storage: sessionStorage })).toEqual(intent);
      await act(async () => root.unmount());
    });
    it("does not consume a newer map request", async () => {
      saveDraft("manual", true);
      expect(acceptMapVenue({ cityId: "manchester", acceptedVenueId: "venue-mcr-1xpt8oe" }, { storage: sessionStorage }).accepted).toBe(true);
      const intent = readPlanningIntent({ storage: sessionStorage })!;
      const arrival = resolvePlanManualArrival({ requested: true, planningIntent: intent, recoveredDraft: readPlanDraftEnvelope(sessionStorage)!.draft, handoff: null });
      const owner = { current: { identity: null, ...readComposerAcceptanceRecords(), pendingMapIntent: sessionStorage.getItem("pubmax:planning-intent:v1")! } };
      expect(acceptMapVenue({ cityId: "london", acceptedVenueId: "pub-c" }, { storage: sessionStorage }).accepted).toBe(true);
      const newer = readPlanningIntent({ storage: sessionStorage });
      const root = createRoot(document.createElement("div"));
      await act(async () => root.render(<PlanManualArrivalNotice arrival={arrival} owner={owner}>{null}</PlanManualArrivalNotice>));
      expect(readPlanningIntent({ storage: sessionStorage })).toEqual(newer);
      await act(async () => root.unmount());
    });
    it("keeps title edits after rejecting a pub from another city", async () => {
      saveDraft("manual", true);
      expect(acceptMapVenue({ cityId: "manchester", acceptedVenueId: "venue-mcr-1xpt8oe" }, { storage: sessionStorage }).accepted).toBe(true);
      window.history.replaceState({}, "", "/plan?build=1");
      await input.mountComposer();
      expect(document.body.textContent).toContain("a different city, so it wasn’t added");
      expect(readPlanningIntent({ storage: sessionStorage })).toBeNull();
      const title = document.querySelector<HTMLInputElement>("#plan-title")!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(title, "Edited Plan");
        title.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await vi.waitFor(() => expect(readPlanDraftEnvelope(sessionStorage)?.draft.title).toBe("Edited Plan"));
      expect(readPlanDraftEnvelope(sessionStorage)?.draft.cityId).toBe("london");
      await input.unmountComposer();
      await input.mountComposer();
      expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).toBe("Edited Plan");
      expect(document.body.textContent).not.toContain("a different city, so it wasn’t added");
    });
    it("appends a pending map pub to a saved manual draft and consumes the intent", async () => {
      saveDraft();
      await mapArrival("pub-c", "coffee");
      expect(readPlanDraftEnvelope(sessionStorage)?.draft.explicitNightContext?.drinkCategory).toBeUndefined();

      expect(readPlanDraftEnvelope(sessionStorage)?.draft.stops.map((stop) => stop.venueId)).toEqual(["pub-a", "pub-b", "pub-c"]);
      expect(readPlanningIntent({ storage: sessionStorage })).toBeNull();
      await vi.waitFor(() => expect(document.querySelectorAll(".planStop__name")).toHaveLength(3));
      expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent?.trim())).toEqual(["Pub A", "Pub B", "Pub C"]);
      await vi.waitFor(() => expect(readPlanDraftEnvelope(sessionStorage)?.draft.stops.map((stop) => stop.venueName)).toEqual(["Pub A", "Pub B", "Pub C"]));
    });

    it("persists a same-city arrival on an anchored draft", async () => {
      saveDraft("manual", true);
      await mapArrival("pub-c");
      expect(readPlanDraftEnvelope(sessionStorage)?.draft.stops.map((stop) => stop.venueId)).toEqual(["pub-a", "pub-b", "pub-c"]);
      expect(readPlanningIntent({ storage: sessionStorage })).toBeNull();
      await input.unmountComposer();
      await input.mountComposer();
      expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent?.trim())).toEqual(["Pub A", "Pub B", "Pub C"]);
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
