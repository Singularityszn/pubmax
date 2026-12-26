import { promises as fs } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as addressRules from "@/lib/curatedVenueName.mjs";
import type { VenueRef } from "@/lib/venueIndex";
import { buildVenueBranches } from "@/scripts/lib/venueBranchIndex";

const fixtures = vi.hoisted(() => {
  const branches = ["Camden", "Islington", "Hackney", "Westminster", "Brent", "Ealing", "Hounslow", "Croydon", "Sutton", "Greenwich", "Lewisham"];
  return {
    index: new Map<string, VenueRef>(branches.map((borough, index) => {
      const id = `venue-crown-${index}`;
      return [id, { id, name: "The Crown", borough, lat: 51.5, lng: -0.1 }];
    })),
    details: branches.map((_, index) => ({
      id: `venue-crown-${index}`, locality: index === 9 ? "Blackheath" : "",
      address: index === 8 ? "15 Carshalton Road" : "",
    })),
  };
});

vi.mock("@/lib/venueIndex", () => ({ getVenueIndex: async () => fixtures.index }));
vi.mock("@/lib/venuePriceIndex", () => ({ getPricedVenues: async () => fixtures.details, peekPricedVenues: () => null }));
vi.mock("@/lib/ukNationalPubSearch.server", () => ({ searchUkNationalPubs: () => ({ status: "ready", hits: [] }) }));
vi.mock("@/lib/pintDrops", () => ({ isLimited: vi.fn(async () => false) }));
vi.mock("@/lib/supabase", () => ({ clientIp: () => "127.0.0.1", hashIp: () => "test-hash" }));

import { GET } from "@/app/api/venue-search/route";
import { searchCuratedVenues } from "@/lib/curatedVenueSearch.server";
import { resolveWantedPaste } from "@/lib/wantedResolve.server";

beforeEach(() => {
  vi.clearAllMocks();
  for (const id of fixtures.index.keys()) {
    if (!id.startsWith("venue-crown-")) fixtures.index.delete(id);
  }
});

describe("branch search before the eight-result limit", () => {
  it.each([
    ["Crown Sutton", "venue-crown-8"],
    ["Crown Greenwich", "venue-crown-9"],
    ["Lewisham Crown", "venue-crown-10"],
    ["Crown Blackheath", "venue-crown-9"],
    ["Crown Carshalton Road", "venue-crown-8"],
  ])("finds %s beyond the first eight namesakes", async (query, id) => {
    const response = await GET(new Request(`https://pubmaxxing.com/api/venue-search?q=${encodeURIComponent(query)}`));
    expect(response.status).toBe(200);
    expect((await response.json()).venues).toEqual([
      expect.objectContaining({ id, name: "The Crown" }),
    ]);
    expect((await resolveWantedPaste(query)).candidates.map((candidate) => candidate.venueId)).toEqual([id]);
  });

  it("narrows to the asked city before the limit", async () => {
    fixtures.index.set("venue-lds-crown", { id: "venue-lds-crown", name: "The Crown", borough: "", lat: 53.8, lng: -1.5 });
    const search = (city: string) => GET(new Request(`https://pubmaxxing.com/api/venue-search?q=The%20Crown&city=${city}`));
    expect((await (await search("leeds")).json()).venues.map(({ id }: { id: string }) => id)).toEqual(["venue-lds-crown"]);
    expect((await search("atlantis")).status).toBe(400);
  });

  it("requires every branch query word and keeps unknown branches absent", async () => {
    expect(await searchCuratedVenues("Crown Sutton Greenwich", 8)).toEqual([]);
    expect(await searchCuratedVenues("Crown Atlantis", 8)).toEqual([]);
  });

  it("rejects stale source rows and stale address corrections before picking a namesake", async () => {
    const older = buildVenueBranches("older", [{ id: "venue-crown-9", address: "15 Carshalton Road" }]);
    const corrections = vi.spyOn(addressRules, "reviewedVenueAddressInputs").mockReturnValueOnce("[]");
    const uncorrected = buildVenueBranches("current", [{ id: "venue-crown-9", address: "15 Carshalton Road" }]);
    corrections.mockRestore();
    const current = buildVenueBranches("current", [{ id: "venue-crown-8", address: "15 Carshalton Road, SM1" }]);
    const read = vi.spyOn(fs, "readFile")
      .mockResolvedValueOnce(older).mockResolvedValueOnce(Buffer.from("current"))
      .mockResolvedValueOnce(uncorrected).mockResolvedValueOnce(Buffer.from("current"))
      .mockResolvedValueOnce(current).mockResolvedValueOnce(Buffer.from("current"));
    vi.stubEnv("NODE_ENV", "production");
    try {
      const sutton = [{ id: "venue-crown-8", name: "The Crown", area: "Sutton" }];
      expect(await searchCuratedVenues("Crown Carshalton Road", 8)).toEqual(sutton);
      expect(await searchCuratedVenues("Crown Carshalton", 8)).toEqual(sutton);
      expect(await searchCuratedVenues("Crown SM1", 8)).toEqual(sutton);
    } finally {
      read.mockRestore();
      vi.unstubAllEnvs();
    }
  });
});
