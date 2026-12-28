
import { JSDOM } from "jsdom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import UnverifiedPubSheet from "@/components/map/UnverifiedPubSheet";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";
import { parseUkBaseRestoreResponse } from "@/components/map/pubmap/useUkBaseStreaming";
import {
  UNNAMED_PUB_LABEL,
  UK_BASE_MANIFEST_PATH,
  createUkBaseLoader,
} from "@/lib/ukBasePubs";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { publishedOsmName } from "../scripts/lib/reviewedOsmNames.mjs";
import { normalizeElements, normalizeUnnamedElements } from "../scripts/lib/ukOsmSeed.mjs";

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { id: "signed-in-drinker" },
    handle: "night_owl",
    identityResolved: true,
    loading: false,
    configured: true,
  }),
}));

function unnamedPub(overrides: Partial<UkBasePub> = {}): UkBasePub {
  return {
    id: "venue-uk-w2",
    name: UNNAMED_PUB_LABEL,
    unnamed: true,
    address: "",
    lat: 51.44,
    lng: -0.12,
    curatedVenueId: "",
    kind: "pub",
    ...overrides,
  };
}

describe("a shard row with no name", () => {
  it("resolves the reviewed Lynsted building to its named pub only for the confirmed pair", async ({ onTestFinished }) => {
    const address = "The Street, Lynsted, ME9 0RJ";
    const building = ["w68665631", "", address, 51.31453, 0.7863617, ""];
    const named = ["n13069601460", "The Black Lion", address, 51.3145531, 0.7863808, ""];
    const drifted = ["n13069601460", "The Black Lion", "Lynsted", 51.3145531, 0.7863808, ""];
    const bounds = { west: 0.78, south: 51.31, east: 0.79, north: 51.32 };
    onTestFinished(() => { vi.unstubAllGlobals(); });
    const serve = (pubs: unknown[]) => {
      const responses: Record<string, unknown> = {
        [UK_BASE_MANIFEST_PATH]: {
          version: 1, urlPrefix: "/data/uk_base/",
          shards: [{ id: "lyn", core: false, count: pubs.length, bbox: [0.7, 51.3, 0.8, 51.4] }],
        },
        "/data/uk_base/lyn.json": { version: 1, cell: "lyn", pubs },
      };
      vi.stubGlobal("fetch", async (input: RequestInfo | URL) => Response.json(responses[String(input)]));
    };
    const read = async (loader: ReturnType<typeof createUkBaseLoader>) =>
      (await loader.pubsForBounds(bounds)).pubs.map((pub) => pub.id);
    for (const rows of [[building], [building, drifted]]) {
      serve(rows);
      const loader = createUkBaseLoader();
      expect(await read(loader)).toContain("venue-uk-w68665631");
      expect(loader.find("venue-uk-w68665631")?.unnamed).toBe(true);
    }
    serve([building, named]);
    const loader = createUkBaseLoader();
    expect(await read(loader)).toEqual(["venue-uk-n13069601460"]);
    expect(loader.find("venue-uk-w68665631")).toEqual(loader.find("venue-uk-n13069601460"));
    expect(loader.find("venue-uk-w68665631")?.name).toBe("The Black Lion");
    const restored = await createUkBaseLoader().restorePub("venue-uk-w68665631", { lat: 51.31453, lng: 0.7863617 });
    expect(restored?.id).toBe("venue-uk-n13069601460");
    expect(restored?.unnamed).toBeUndefined();
    const closed = createUkBaseLoader({ closedOsmRefs: new Set(["n13069601460"]) });
    expect(await read(closed)).toEqual([]);
    expect(closed.find("venue-uk-w68665631")).toBeNull();
  });
});

describe("the unnamed pub on the map and the restore route", () => {
  it("survives the cold-restore route, so a saved unnamed pub reopens", () => {
    const pub = unnamedPub();
    expect(parseUkBaseRestoreResponse({ pub }, pub.id)).toEqual(pub);
  });
});

function stateFor(pub: UkBasePub): CommunityPricesState {
  return {
    byVenueId: new Map([[pub.id, []]]),
    signalsByVenueId: new Map(),
    freshestByVenueId: new Map(),
    noAlcoholIndexStatus: "idle",
    provisionalBaseVenueIds: new Set(),
    loadProvisionalBaseVenues: () => {},
    loadVenue: () => {},
    venuePriceStatus: new Map([[pub.id, "ready"]]),
    loadNoAlcoholIndex: () => {},
    loadDrinkCategoryIndex: () => {},
    drinkCategoryIndexStatus: new Map(),
    submit: async () => ({ ok: true, attribution: { status: "anonymous" }, price: null, pintTrust: null, confirmationOutcome: null }),
    submitVenueSignal: async () => ({ ok: true }),
    submitting: false,
    reportPrice: () => {},
    reportedIds: new Set<string>(),
  };
}

describe("the unnamed pub's sheet", () => {
  const render = (pub: UkBasePub) =>
    renderToStaticMarkup(
      createElement(UnverifiedPubSheet, {
        pub,
        communityPrices: stateFor(pub),
        experienceLens: "all",
        drinkLensCategory: null,
      }),
    );

  it("says the name is not known yet, and still takes a price", () => {
    const html = render(unnamedPub());
    expect(html).toContain("unverifiedPubName");
    expect(html).toContain(">Pub</h2>");
    expect(html).toContain("We don’t know this pub’s name yet.");
    const sheet = JSDOM.fragment(html);
    const priceInput = sheet.querySelector<HTMLInputElement>('input[inputmode="decimal"]');
    expect(priceInput).not.toBeNull();
    expect(priceInput?.disabled).toBe(false);
  });
});

describe("the nameless OSM pubs, from the raw elements", () => {
  const node = (id: number, tags: Record<string, string>, extra: Record<string, unknown> = {}) => ({
    type: "node",
    id,
    lat: 51.5,
    lon: -0.1,
    tags,
    ...extra,
  });

  it("splits the pack cleanly: named stay in `pubs`, unnamed never do", () => {
    const elements = [
      node(1, { amenity: "pub", name: "The Anchor" }),
      node(2, { amenity: "pub" }),
      node(2, { amenity: "pub" }), // a shared chunk edge returns it twice
      node(3, { amenity: "pub", name: "" }),
    ];
    expect(normalizeElements(elements).map((pub) => pub.osmId)).toEqual(["node/1"]);
    expect(normalizeUnnamedElements(elements).map((pub) => pub.osmId)).toEqual(["node/2", "node/3"]);
  });
});

describe("current evidence on an otherwise unnamed UK pub", () => {
  const hall = {
    type: "node", id: 14372547775, lat: 51.5110272, lon: -0.1334668,
    tags: {
      amenity: "pub", "addr:housenumber": "30", "addr:street": "Shaftesbury Avenue", "addr:postcode": "W1D 7EP",
      brand: "Wetherspoon", start_date: "2026-11-17",
      website: "https://www.jdwetherspoon.com/pubs/the-piccadilly-hall-london/",
    },
  };
  const gate = {
    type: "way", id: 1571562710, center: { lat: 53.513888, lon: -2.4512778 },
    tags: {
      amenity: "pub", "addr:housename": "The Gatehouse", "addr:street": "Cherington Drive",
      "addr:city": "Tyldesley", "addr:postcode": "M29 8WE",
    },
  };
  const display = (element: unknown) => publishedOsmName(normalizeUnnamedElements([element])[0]);

  it("names the exact Shoeburyness building while its original tags still hold", () => {
    const building = {
      type: "way", id: 1534692609, center: { lat: 51.5448921, lon: 0.7782707 },
      tags: { amenity: "pub", building: "yes" },
    };
    expect(display(building)).toBe("The Angel Inn");
    expect(display({ ...building, id: 1534692610 })).toBe("");
    expect(display({ ...building, center: { lat: 51.544925, lon: 0.7782 } })).toBe("");
    for (const change of [
      { building: "no" }, { "addr:postcode": "SS3 8UD" }, { disused: "yes" },
      { operator: "Another operator" }, { website: "https://example.org/" },
    ]) expect(display({ ...building, tags: { ...building.tags, ...change } })).toBe("");
    const renamed = { ...building, tags: { ...building.tags, name: "New name" } };
    expect(publishedOsmName(normalizeElements([renamed])[0])).toBe("New name");
  });

  it("names only the reviewed Rostrevor Inn building and leaves the pub next door alone", () => {
    const building = {
      type: "way", id: 849476803, center: { lat: 54.1004879, lon: -6.197252 },
      tags: { amenity: "pub", building: "yes" },
    };
    expect(display(building)).toBe("The Rostrevor Inn");
    expect(display({ ...building, id: 1497437239 })).toBe("");
    expect(display({ ...building, center: { lat: 54.1004399, lon: -6.1970802 } })).toBe("");
    for (const change of [
      { building: "no" }, { "addr:housenumber": "37" }, { "addr:postcode": "BT34 3BB" },
      { operator: "Other operator" }, { website: "https://example.org" }, { disused: "yes" },
    ]) expect(display({ ...building, tags: { ...building.tags, ...change } })).toBe("");
    const renamed = { ...building, tags: { ...building.tags, name: "Changed name" } };
    expect(publishedOsmName(normalizeElements([renamed])[0])).toBe("Changed name");
  });

  const brook = {
    type: "way", id: 148755881, center: { lat: 51.4973241, lon: -0.2230041 },
    tags: {
      amenity: "pub", "addr:housenumber": "170", "addr:street": "Shepherds Bush Road",
      "addr:city": "London", "addr:postcode": "W6 7PB", building: "hotel", operator: "Youngs", brand: "Young's",
    },
  };
  const bear = {
    type: "way", id: 1442617439, center: { lat: 53.1465778, lon: -2.4374293 },
    tags: {
      amenity: "pub", "addr:housename": "Bear's Paw Hotel", "addr:street": "School Lane",
      "addr:postcode": "CW11 3QN", building: "yes", website: "https://thebearspaw.co.uk/",
    },
  };

  it("keeps the two hotel names on their reviewed premises and lets a new name win", () => {
    expect(display(brook)).toBe("Brook Green Hotel");
    expect(display(bear)).toBe("The Bear’s Paw");
    expect(display({ ...brook, id: 3790320757, type: "node" })).toBe("");
    expect(display({ ...bear, id: 579044582 })).toBe("");
    expect(display({ ...bear, id: 2552991019, type: "node" })).toBe("");
    for (const hotel of [brook, bear]) {
      const named = { ...hotel, tags: { ...hotel.tags, name: "New name" } };
      expect(publishedOsmName(normalizeElements([named])[0])).toBe("New name");
      expect(normalizeUnnamedElements([named])).toEqual([]);
      expect(display({ ...hotel, center: { ...hotel.center, lat: hotel.center.lat + 0.00001 } })).toBe("");
      for (const change of [
        { operator: "Other" }, { brand: "Other" }, { "addr:postcode": "W6 7PA" },
        { "addr:street": "Next Road" }, { website: "https://other.example/" },
        { "contact:website": "https://other.example/" }, { disused: "yes" }, { building: undefined },
      ]) expect(display({ ...hotel, tags: { ...hotel.tags, ...change } })).toBe("");
    }
    expect(display({ ...brook, tags: { ...brook.tags, operator: undefined } })).toBe("");
    expect(display({ ...brook, tags: { ...brook.tags, brand: undefined } })).toBe("");
    expect(display({ ...bear, tags: { ...bear.tags, website: undefined } })).toBe("");
    expect(display({ ...bear, tags: { ...bear.tags, "addr:housename": "Another Hotel" } })).toBe("");
  });


  it("keeps the raw split and uses only the exact operator branch or reviewed building for display", () => {
    expect(normalizeElements([hall, gate])).toEqual([]);
    expect(normalizeUnnamedElements([hall, gate]).every((pub) => !("name" in pub))).toBe(true);
    expect(display(hall)).toBe("Piccadilly Hall");
    expect(display(gate)).toBe("The Gatehouse");
  });

  it("drops the exception on a move, a changed address, a different operator or an absent source", () => {
    expect(display({ ...hall, lat: 51.52 })).toBe("");
    expect(display({ ...gate, id: 1 })).toBe("");
    for (const change of [
      { brand: "Another" }, { "addr:housenumber": "31" }, { website: undefined },
      { website: hall.tags.website + "other" }, { start_date: "2026-12-01" },
    ]) expect(display({ ...hall, tags: { ...hall.tags, ...change } })).toBe("");
    for (const change of [{ "addr:housename": "" }, { "addr:postcode": "M29 8AB" }, { "addr:street": "Next Road" }]) {
      expect(display({ ...gate, tags: { ...gate.tags, ...change } })).toBe("");
    }
    const changed = { ...hall, tags: { ...hall.tags, name: "A new name" } };
    expect(publishedOsmName(normalizeElements([changed])[0])).toBe("A new name");
  });
});
