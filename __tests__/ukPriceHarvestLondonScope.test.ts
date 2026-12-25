
import { describe, expect, it } from "vitest";

import {
  addCuratedLondonWebsiteHosts,
} from "../scripts/harvest/uk-prices/londonScope.mjs";
import { isHarvestableOperatorUrl } from "@/lib/harvest/sourcePolicy";
import { defined } from "@/__tests__/helpers/defined";

describe("uk price harvest London scope", () => {

  describe("curated London websites as candidate hosts", () => {
    const curated = (pubName: string, website: string, latitude = 51.5424525, longitude = -0.0076175) => ({
      pub_name: pubName,
      address: `${pubName} Road, London`,
      latitude,
      longitude,
      website,
    });

    it("adds a curated venue's own website, attached to its curated id and position", () => {
      const hosts: Array<{ host: string; pubs: Array<Record<string, unknown>>; seedPages?: string[] }> = [];
      const counts = addCuratedLondonWebsiteHosts(hosts, {
        datasetRows: [
          curated("The Bat and Ball", "https://www.thebatandball.com/"),
          curated("Joyau", "https://joyau.co/london", 51.5554908, 0.0188248),
        ],
        isHarvestableOperatorUrl,
      });
      expect(counts).toMatchObject({ added: 2, hostsAdded: 2, refused: 0, alreadyCandidate: 0 });
      const bat = defined(hosts.find((entry) => entry.host === "thebatandball.com"));
      const pub = defined(bat.pubs[0]);
      expect(pub.venueId).toMatch(/^venue-[0-9a-z]+$/);
      expect(pub.venueId).not.toMatch(/^venue-uk-/);
      expect(pub).toMatchObject({ name: "The Bat and Ball", lat: 51.5424525, lng: -0.0076175, osmId: null });
      expect(bat.seedPages).toEqual([]);
      // A website naming one page on a host is opened first.
      expect(defined(hosts.find((entry) => entry.host === "joyau.co")).seedPages).toEqual(["https://joyau.co/london"]);
    });

    it("refuses an aggregator, a social page, a source-table estate host and a policy-refused host", () => {
      const hosts: Array<{ host: string; pubs: unknown[] }> = [];
      const counts = addCuratedLondonWebsiteHosts(hosts, {
        datasetRows: [
          curated("Aggregated", "https://www.pint-prices.com/pub/aggregated"),
          curated("Social", "https://www.facebook.com/somepub"),
          curated("Goldengrove", "https://www.jdwetherspoon.com/pubs/all-pubs/england/london/goldengrove-stratford"),
          curated("Api Spoons", "https://api.jdwetherspoon.com/pub/1"),
          curated("Toby Carvery", "https://www.tobycarvery.co.uk/restaurants/london/somepub"),
        ],
        isHarvestableOperatorUrl,
        sourceTableHosts: ["jdwetherspoon.com"],
      });
      expect(counts).toMatchObject({ added: 0, refused: 5 });
      expect(hosts).toEqual([]);
    });
  });
});
