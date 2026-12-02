import { JSDOM } from "jsdom";
import { createElement } from "react";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import LandlordPanel from "@/components/LandlordPanel";
import MenuCategoryGrid from "@/components/drinks/MenuCategoryGrid";
import VenueInspectorHeader from "@/components/map/inspector/VenueInspectorHeader";
import VenueGettingHomeTab from "@/components/map/inspector/VenueGettingHomeTab";
import VenueStoryTab from "@/components/map/inspector/VenueStoryTab";
import type { Venue } from "@/lib/venues";

function venue(kind: Venue["kind"]): Venue {
  return {
    id: `venue-${kind}`,
    name: "Fixture Venue",
    address: "1 Test Street",
    latitude: 51.5,
    longitude: -0.12,
    primaryBorough: "Camden",
    visibleBoroughs: ["Camden"],
    prices: [],
    cheapestPrice: null,
    cheapestPint: "",
    averagePrice: null,
    hasStory: false,
    latestContributorPrice: null,
    latestContributorAt: null,
    amenities: {
      food: kind === "food",
      cocktails: kind === "bar",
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
    kind,
  };
}

function headerMarkup(value: Venue): string {
  return renderToStaticMarkup(
    createElement(VenueInspectorHeader, {
      venue: value,
      TABS: [],
      tab: "overview",
      tabRefs: {
        current: {
          overview: null,
          photos: null,
          pints: null,
          menu: null,
          story: null,
        },
      },
      selectTab: () => {},
      onTabKeyDown: () => {},
    }),
  );
}

describe("shared inspector venue copy", () => {
  it("gives late-food photos a kind-honest accessible name", () => {
    const html = headerMarkup({
      ...venue("food"),
      imageUrl: "https://fixture-venue.example/exterior.jpg",
    });

    expect(html).toContain(
      'alt="Fixture Venue exterior or late-food venue interior photo"',
    );
    expect(html).toContain("Photo: pub website");
    expect(html).not.toContain("bar photo");
  });

  it("names the real venue without claiming a photo or photo credit when none is available", () => {
    const html = headerMarkup(venue("food"));

    expect(html).toContain('aria-label="No photo available for Fixture Venue"');
    expect(html).toContain("No photo yet");
    expect(html).not.toContain("interior photo");
    expect(html).not.toContain("Photo:");
    expect(html).not.toContain("venueImage__provenance");
  });

  it("gives late-food Ask actions kind-honest accessible copy", () => {
    const html = renderToStaticMarkup(
      createElement(LandlordPanel, {
        venueId: "venue-food",
        venueName: "Fixture Venue",
        venueKind: "food",
      }),
    );

    expect(html).toContain("Tell me about this late-food venue");
    expect(html).toContain('aria-label="Ask about this late-food venue"');
    expect(html).not.toContain("this pub");
  });

  it("gives late-food menu guidance kind-honest copy", () => {
    const html = renderToStaticMarkup(
      createElement(MenuCategoryGrid, {
        tiles: [
          {
            id: "food",
            kind: "food-external",
            label: "Food menu",
            href: "https://food.example/menu",
          },
        ],
        venueKind: "food",
        onOpenDrinks: () => {},
      }),
    );

    expect(html).toContain("late-food venue");
    expect(html).not.toContain("pub");
  });

  it("does not invite Pint Drops or call late-food lore a pub", () => {
    const html = renderToStaticMarkup(
      createElement(VenueStoryTab, {
        venue: venue("food"),
        tab: "story",
        drops: [],
        cityId: "london",
        cityLandmarks: [],
        cityStoryBands: [],
      }),
    );

    expect(html).toContain("late-food venue");
    expect(html).not.toContain("this pub");
    expect(html).not.toContain("Pint Drop");
  });

  it("keeps late-food last-ride transport useful without pint branding", async () => {
    const stream = await renderToReadableStream(
      createElement(VenueGettingHomeTab, {
        venue: venue("food"),
        openRequest: true,
        cityId: "london",
        onDecision: () => {},
      }),
    );
    await stream.allReady;
    const document = new JSDOM(await new Response(stream).text()).window.document;

    expect(document.querySelector('[aria-label="Last train"]')).not.toBeNull();
    expect(document.body.textContent).toContain("Checking live trains");
    expect(document.body.textContent).toContain("Buses nearby");
    expect(document.querySelector('[aria-label="Look after each other"]')).not.toBeNull();
    expect(document.body.textContent).not.toContain("Last Pint");
  });

  it("keeps TfL buses on London getting-home sheets only", () => {
    const html = renderToStaticMarkup(
      createElement(VenueGettingHomeTab, {
        venue: venue("pub"),
        openRequest: true,
        cityId: "manchester",
        onDecision: () => {},
      }),
    );

    expect(html).not.toContain("Buses nearby");
  });
});
