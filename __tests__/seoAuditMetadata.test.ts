import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { generateMetadata as historicMetadata } from "@/app/historic/page";
import { generateMetadata } from "@/app/pint-index/page";
import { metadata as crawlsMetadata } from "@/app/crawls/page";
import { metadata as mapMetadata } from "@/app/map/page";
import { metadata as palMetadata } from "@/app/pal/page";
import { metadata as tonightMetadata } from "@/app/tonight/page";
import { metadata as momentMetadata } from "@/app/moment/page";
import { metadata as homeMetadata } from "@/app/page";

// The committed public snapshot is a genuine empty read. A populated fixture
// is exercised by the admission tests, independently of this display wording.
describe("the public discovery metadata", () => {
  it("keeps the unfiltered historic register crawlable past page one", async () => {
    const page = await historicMetadata({ searchParams: Promise.resolve({ page: "2", pm_entry: "uk" }) });
    expect(page.alternates?.canonical).toBe("/historic?page=2");
    expect(page.openGraph?.url).toBe("https://pubmaxxing.com/historic?page=2");
    const sorted = await historicMetadata({ searchParams: Promise.resolve({ page: "2", sort: "az" }) });
    expect(sorted.alternates?.canonical).toBe("/historic");
  });

  it("keeps the private composer and its return links out of search", () => {
    expect(momentMetadata.robots).toMatchObject({ index: false });
    expect(momentMetadata.alternates?.canonical).toBe("/moment");
  });

  it("gives the homepage its own friends-and-planning description in the document head", () => {
    expect(homeMetadata.title).toEqual({
      absolute: "PUBMAXX | Cheap pints, pubs and bars in London",
    });
    expect(homeMetadata.description).toContain("Plan a crawl and share the route with your mates");
    expect(homeMetadata.openGraph?.description).toBe(homeMetadata.description);
    expect(homeMetadata.twitter?.description).toBe(homeMetadata.description);
  });

  it("keeps Tonight out of search while providing a generic share image", () => {
    expect(tonightMetadata.title).toBe("Vibes in London");
    expect(tonightMetadata.alternates?.canonical).toBe("/tonight");
    expect(tonightMetadata.robots).toEqual({ index: false, follow: false });
    expect(tonightMetadata.openGraph).toMatchObject({
      url: "/tonight",
      images: [{ url: "/tonight/opengraph-image", width: 1200, height: 630 }],
    });
    expect(tonightMetadata.twitter).toMatchObject({
      card: "summary_large_image",
      images: ["/tonight/opengraph-image"],
    });
  });

  it("gives Pub Pal its own canonical and matching share cards", () => {
    expect(palMetadata.title).toBe("Plan your night with Pub Pal");
    expect(palMetadata.alternates?.canonical).toBe("/pal");
    expect(palMetadata.openGraph).toMatchObject({
      title: "Plan your night with Pub Pal",
      url: "/pal",
      images: [{ url: "/pal/circuit-robin-512.png" }],
    });
    expect(palMetadata.twitter).toMatchObject({
      title: "Plan your night with Pub Pal",
      images: ["/pal/circuit-robin-512.png"],
    });
  });

  it("gives the London map its own canonical and matching share cards", () => {
    expect(mapMetadata.title).toBe("London pub map with pint prices");
    expect(mapMetadata.alternates?.canonical).toBe("/map");
    expect(mapMetadata.openGraph).toMatchObject({
      title: "London pub map with pint prices",
      url: "/map",
      images: [{ url: "/api/city-map-card?city=london" }],
    });
    expect(mapMetadata.twitter).toMatchObject({
      title: "London pub map with pint prices",
      images: ["/api/city-map-card?city=london"],
    });
  });

  it("names the Pint Index content without duplicating the layout's brand suffix", async () => {
    const metadata = await generateMetadata({});
    expect(metadata.title).toBe("London pint prices by borough and fare zone");
    expect(metadata.description).toContain("fare zone");
    expect(metadata.alternates?.canonical).toBe("/pint-index");
    expect(metadata.openGraph).toMatchObject({ title: metadata.title, description: metadata.description });
    expect(metadata.twitter).toMatchObject({ title: metadata.title, description: metadata.description });
  });

  it("names the existing London crawl directory and retains its canonical", () => {
    expect(crawlsMetadata.title).toBe("Free, self-guided London pub crawl routes");
    expect(crawlsMetadata.alternates?.canonical).toBe("/crawls");
    expect(crawlsMetadata.openGraph).toMatchObject({ title: "Free, self-guided London pub crawl routes", url: "/crawls" });
    expect(crawlsMetadata.twitter).toMatchObject({ title: "Free, self-guided London pub crawl routes" });
  });
});
