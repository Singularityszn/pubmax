// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/useStaggeredRead", () => ({ useStaggeredRead: () => true }));
vi.mock("@/components/visits/VisitReportPanel", () => ({ default: () => null }));
vi.mock("@/components/legal/DataCreditsLink", () => ({ default: () => null }));

import VenueStoryTab from "@/components/map/inspector/VenueStoryTab";
import type { Venue } from "@/lib/venues";

const venue: Venue = {
  id: "venue-test",
  name: "Test pub",
  address: "1 Test Street",
  latitude: 51.5,
  longitude: -0.12,
  primaryBorough: "Camden",
  visibleBoroughs: [],
  prices: [],
  cheapestPrice: null,
  cheapestPint: "",
  averagePrice: null,
  hasStory: false,
  latestContributorPrice: null,
  latestContributorAt: null,
  amenities: {
    food: false, cocktails: false, beerGarden: false, liveSports: false,
    liveMusic: false, pubQuiz: false, darts: false, pool: false,
    happyHour: false, karaoke: false, nonAlcoholic: false,
  },
  website: "",
  bookingLink: "",
  imageUrl: "",
  description: "",
  dataQualityNotes: [],
  sourceDatasets: [],
  curation: {},
  kind: "pub",
};
const fact = {
  source: "nhle",
  fact: "Grade II listed public house.",
  sourceRef: "https://historicengland.org.uk/listing/the-list/list-entry/1111111",
};
let host: HTMLDivElement;
let root: Root;
const reads: Array<{ signal: AbortSignal; resolve: (response: Response) => void; reject: (error: Error) => void }> = [];

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  reads.length = 0;
  vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => new Promise<Response>((resolve, reject) => {
    reads.push({ signal: init.signal as AbortSignal, resolve, reject });
  })));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render(value = venue) {
  await act(async () => root.render(createElement(VenueStoryTab, {
    venue: value, tab: "story", drops: [], cityId: "london", cityLandmarks: [], cityStoryBands: [], cityCuratedCrawls: [],
  })));
}

it.each(["degraded", "http", "network", "invalid-json", "invalid-payload"])("does not claim absence after a %s read failure", async (failure) => {
  await render();
  expect(host.textContent).not.toContain("No heritage note");
  await act(async () => {
    if (failure === "network") reads[0]!.reject(new Error("Test network failure"));
    else reads[0]!.resolve(failure === "http" ? new Response(null, { status: 503 })
      : failure === "invalid-json" ? new Response("{")
        : failure === "invalid-payload" ? Response.json({ status: "ready" })
          : Response.json({ status: "degraded", facts: [] }));
  });
  expect(host.querySelector('[role="status"]')?.textContent).toContain("couldn't check");
  expect(host.textContent).not.toContain("No heritage note");
});

it("keeps a cited fact visible when another heritage source fails", async () => {
  await render();
  await act(async () => reads[0]!.resolve(Response.json({ status: "degraded", facts: [fact] })));
  expect(host.querySelector(".heritageFactText")?.textContent).toBe(fact.fact);
  expect(host.querySelector<HTMLAnchorElement>(".heritageFactCite")?.href).toBe(fact.sourceRef);
  expect(host.querySelector('[role="status"]')?.textContent).toContain("couldn't check");
  expect(host.textContent).not.toContain("No heritage note");
});

it("shows absence only after a successful empty read", async () => {
  await render();
  await act(async () => reads[0]!.resolve(Response.json({ status: "ready", facts: [] })));
  expect(host.querySelector('[role="status"]')).toBeNull();
  expect(host.textContent).toContain("No heritage note");
});

it("preserves verified facts when a refresh fails", async () => {
  await render();
  await act(async () => reads[0]!.resolve(Response.json({ status: "ready", facts: [fact] })));
  await render({ ...venue, name: "Test pub renamed" });
  await act(async () => reads[1]!.reject(new Error("Test network failure")));
  expect(host.querySelector(".heritageFactText")?.textContent).toBe(fact.fact);
  expect(host.querySelector('[role="status"]')?.textContent).toContain("couldn't check");
});

it("does not attach an old venue's late failure or facts to the new venue", async () => {
  await render();
  await render({ ...venue, id: "venue-other", name: "Other test pub" });
  expect(reads[0]!.signal.aborted).toBe(true);
  await act(async () => reads[1]!.resolve(Response.json({ status: "ready", facts: [] })));
  await act(async () => reads[0]!.resolve(Response.json({ status: "degraded", facts: [fact] })));
  expect(host.querySelector(".heritageFactText")).toBeNull();
  expect(host.querySelector('[role="status"]')).toBeNull();
  expect(host.textContent).toContain("No heritage note for Other test pub");
});
