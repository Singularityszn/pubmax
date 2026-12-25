import { describe, expect, it } from "vitest";

import {
  searchUkBasePubsByName,
} from "@/lib/ukBasePubSearch";
import { parseUkBaseShard, type UkBasePub } from "@/lib/ukBasePubs";
import { defined } from "@/__tests__/helpers/defined";

function basePub(overrides: Partial<UkBasePub> & { id: string; name: string }): UkBasePub {
  return {
    address: "",
    lat: 53.38,
    lng: -1.47,
    curatedVenueId: "",
    kind: "pub",
    ...overrides,
  };
}

const SHEFFIELD_CENTRE: [number, number] = [-1.47, 53.38];

describe("searchUkBasePubsByName — resident shards only", () => {
  it("shows the reopened King's Lynn pub under both names without renaming the other Wildfowler", () => {
    const pubs = parseUkBaseShard({ pubs: [
      ["w286088040", "The Wildfowler", "32 Gayton Road", 52.75632, 0.42898, ""],
      ["w394197103", "The Wildfowler", "", 52.75554, 0.29357, ""],
    ] });
    const find = (query: string) => searchUkBasePubsByName({
      pubs, query, userLocation: null, mapCenter: [0.42898, 52.75632],
    }).map(({ id, name }) => ({ id, name }));
    const reopened = { id: "venue-uk-w286088040", name: "The Queen Elizabeth" };
    expect(pubs[0]).toMatchObject({ ...reopened, sourceName: "The Wildfowler" });
    expect(find("Queen Elizabeth")).toEqual([reopened]);
    expect(find("Wildfowler")).toEqual([reopened, { id: "venue-uk-w394197103", name: "The Wildfowler" }]);
  });

  it("matches the Hornsea pub by name and town and preserves a later mapped address", () => {
    const pubs = parseUkBaseShard({ pubs: [
      ["n429269516", "The Pike & Heron", "", 53.91076, -0.17423, ""],
      ["n13", "New Inn", "High Street, York", 53.9, -1, ""],
    ] });
    const find = (query: string) => searchUkBasePubsByName({
      pubs, query, userLocation: null, mapCenter: [-0.17423, 53.91076],
    }).map(row => row.id);
    expect(find("New Inn Hornsea")).toEqual(["venue-uk-n429269516"]);
    expect(find("Pike & Heron Hornsea")).toEqual(["venue-uk-n429269516"]);
    expect(find("New Inn Hull")).toEqual([]);
    const updated = parseUkBaseShard({ pubs: [
      ["n429269516", "The Pike & Heron", "Updated address", 53.91076, -0.17423, ""],
    ] });
    expect(updated[0]?.address).toBe("Updated address");
  });

  it("matches a resident pub by normalised name and keeps the whole record", () => {
    const fatCat = basePub({
      id: "venue-uk-n-fat",
      name: "The Fat Cat",
      address: "23 Alma Street",
      lat: 53.391,
      lng: -1.477,
    });
    const result = searchUkBasePubsByName({
      pubs: [
        fatCat,
        basePub({ id: "venue-uk-n-other", name: "The Bath Hotel" }),
      ],
      query: "  FAT   cat ",
      userLocation: null,
      mapCenter: SHEFFIELD_CENTRE,
    });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: "venue-uk-n-fat",
      name: "The Fat Cat",
      address: "23 Alma Street",
      pub: fatCat,
    });
    expect(defined(result[0]).distanceLabel).toBe("");
  });

  it("ranks prefix matches ahead of substring matches, then nearest", () => {
    // "Ahead Arms" only hits via includes (tier 2); the Head* names start a
    // word (tier 1). Nearest wins inside a tier.
    const result = searchUkBasePubsByName({
      pubs: [
        basePub({
          id: "venue-uk-n-sub",
          name: "Ahead Arms",
          lat: 53.38,
          lng: -1.47,
        }),
        basePub({
          id: "venue-uk-n-far-prefix",
          name: "Head of Steam",
          lat: 53.5,
          lng: -1.6,
        }),
        basePub({
          id: "venue-uk-n-near-prefix",
          name: "Head of the River",
          lat: 53.381,
          lng: -1.471,
        }),
      ],
      query: "head",
      userLocation: null,
      mapCenter: SHEFFIELD_CENTRE,
    });
    expect(result.map((row) => row.id)).toEqual([
      "venue-uk-n-near-prefix",
      "venue-uk-n-far-prefix",
      "venue-uk-n-sub",
    ]);
  });
});
