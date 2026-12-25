import { describe, expect, it } from "vitest";

import {
  PUB_SITE_MENU_PAGES,
  THIRD_PARTY_SITE_HOSTS,
  permittedPubSite,
  renderedMenuLinks,
  seedOsmMenuTags,
  singlePubSiteTargets,
} from "../scripts/harvest/uk-prices/pubSites.mjs";

const pub = (osmId: string, name: string, website?: string) => ({
  osmId,
  name,
  postcode: "E15 1AA",
  lat: 51.54,
  lng: -0.004,
  ...(website ? { website } : {}),
});

describe("a pub's own website as a crawl input", () => {
  it("permits a pub's own site and refuses what the source table or the third-party rule refuses", () => {
    expect(permittedPubSite("tapeast.co.uk")).toEqual({
      url: "https://tapeast.co.uk",
      host: "tapeast.co.uk",
      origin: "https://tapeast.co.uk",
    });
    expect(permittedPubSite("https://www.tobycarvery.co.uk/restaurants/london/eltham")).toBeNull();
    expect(permittedPubSite("https://www.facebook.com/somepub")).toBeNull();
    expect(permittedPubSite("")).toBeNull();
    expect(THIRD_PARTY_SITE_HOSTS.test("instagram.com")).toBe(true);
  });

  it("renders only a site that serves exactly one pub, within --only", () => {
    const pubs = [
      pub("node/1", "Tap East", "http://www.tapeast.co.uk/"),
      pub("node/2", "Fox & Hounds", "https://www.estate.example/fox-and-hounds-forest-gate"),
      pub("node/3", "Little Driver", "https://www.estate.example/little-driver-bow"),
      pub("way/4", "Lvls", "https://www.lvls.london/"),
      pub("node/5", "No Site"),
    ];
    expect(singlePubSiteTargets(pubs).map((target) => [target.host, target.venueId])).toEqual([
      ["tapeast.co.uk", "venue-uk-n1"],
      ["lvls.london", "venue-uk-w4"],
    ]);
    expect(singlePubSiteTargets(pubs, { only: ["lvls.london"] }).map((target) => target.name)).toEqual(["Lvls"]);
    expect(singlePubSiteTargets(pubs, { only: ["estate.example"] })).toEqual([]);
    expect(singlePubSiteTargets(pubs, { idPrefix: "venue-ie-" }).map((target) => target.venueId))
      .toEqual(["venue-ie-n1", "venue-ie-w4"]);
  });

  it("opens only the site's own drinks links, once each, capped", () => {
    const links = [
      "https://kingeddies.co.uk/home/menu/",
      "https://kingeddies.co.uk/home/menu/#top",
      "https://kingeddies.co.uk/",
      "https://kingeddies.co.uk/drinks",
      "https://kingeddies.co.uk/privacy-policy",
      "https://www.instagram.com/kingeddies/menu",
      { href: "/wine-list" },
      "https://kingeddies.co.uk/cocktails",
    ];
    expect(renderedMenuLinks(links, "https://kingeddies.co.uk/")).toEqual([
      "https://kingeddies.co.uk/home/menu/",
      "https://kingeddies.co.uk/drinks",
      "https://kingeddies.co.uk/wine-list",
    ]);
    expect(PUB_SITE_MENU_PAGES).toBe(3);
    expect(renderedMenuLinks("not a list", "https://kingeddies.co.uk/")).toEqual([]);
  });

  it("seeds an OSM menu only for its own singly assigned pub site", () => {
    const entry = (host: string, ...ids: number[]) => ({
      host, origin: `https://${host}`, pubs: ids.map((id) => pub(`node/${id}`, "Red Lion")),
    });
    const hosts = [
      entry("redlion.example", 1), entry("estate.example", 2, 3),
      entry("othersite.example", 4), entry("conflict.example", 5), entry("wrongbranch.example", 6),
    ];
    const tag = (id: number, menu: string) => ({
      type: "node", id, tags: { amenity: "pub", "website:menu": menu },
    });
    const menus = [
      tag(1, "https://www.redlion.example/uploads/a32.pdf#page=1"),
      tag(2, "https://estate.example/menu"), tag(4, "https://liefer.example/menu"),
      tag(5, "https://conflict.example/menu"), tag(5, "https://conflict.example/other-menu"),
      tag(6, "https://wrongbranch.example/venues/barnet-fox/menu"),
    ];
    expect(seedOsmMenuTags(hosts, [{ elements: menus }, { elements: menus.slice(0, 1) }])).toEqual({
      taggedPubs: 5, seededHosts: new Set(["redlion.example"]),
    });
    expect(hosts[0]).toMatchObject({ osmMenuUrl: "https://www.redlion.example/uploads/a32.pdf" });
  });
});
