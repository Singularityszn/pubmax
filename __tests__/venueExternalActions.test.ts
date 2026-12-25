import { describe, expect, it } from "vitest";

import {
  resolveBookingAction,
  venueExternalActions,
} from "@/lib/venueExternalActions";
import type { Venue } from "@/lib/venues";

function venue(over: Partial<Venue> = {}): Venue {
  return {
    id: "venue-test",
    name: "The Test Arms",
    address: "1 Test Street",
    latitude: 51.5,
    longitude: -0.12,
    primaryBorough: "Camden",
    visibleBoroughs: ["Camden"],
    prices: [],
    cheapestPrice: 5.5,
    cheapestPint: "Lager",
    averagePrice: null,
    hasStory: false,
    latestContributorPrice: null,
    latestContributorAt: null,
    amenities: {
      food: false,
      cocktails: false,
      beerGarden: false,
      liveSports: false,
      liveMusic: false,
      pubQuiz: false,
      darts: false,
      pool: false,
      happyHour: false,
      karaoke: false,
      nonAlcoholic: false,
    },
    website: "",
    bookingLink: "",
    imageUrl: "",
    description: "",
    dataQualityNotes: [],
    sourceDatasets: [],
    curation: {},
    ...over,
  } as Venue;
}

describe("resolveBookingAction", () => {
  it("rejects javascript: booking and website URLs and still resolves safely", () => {
    const resolved = resolveBookingAction({
      name: "The Test Arms",
      bookingUrl: "javascript:alert(1)",
      websiteUrl: "javascript:alert(1)",
    });
    expect(resolved.tier).toBe("search");
  });
});

describe("venueExternalActions", () => {
  it("surfaces Book a table when bookingLink is http(s)", () => {
    const actions = venueExternalActions(
      venue({ bookingLink: "https://book.example/table" }),
    );
    expect(actions).toEqual([
      {
        kind: "book",
        label: "Book a table",
        href: "https://book.example/table",
        tier: "direct",
      },
    ]);
  });

  it.each([
    ["bar", "Bar website"],
    ["food", "Late-food venue website"],
    ["club", "Venue website"],
    ["restaurant", "Venue website"],
  ] as const)("labels a %s website without calling it a pub", (kind, label) => {
    const actions = venueExternalActions(
      venue({ kind, website: `https://${kind}.example/` }),
    );

    expect(actions.find((action) => action.kind === "website")).toMatchObject({
      kind: "website",
      label,
    });
  });

  it("emits Order food when orderUrl is http(s)", () => {
    const actions = venueExternalActions(
      venue({
        website: "https://pub.example/",
        orderUrl: "https://order.example/pub",
        amenities: { ...venue().amenities, food: true },
      }),
    );
    expect(actions.map((a) => a.kind)).toEqual(["book", "menu", "order"]);
    expect(actions.find((a) => a.kind === "order")).toEqual({
      kind: "order",
      label: "Order food",
      href: "https://order.example/pub",
    });
  });
});
