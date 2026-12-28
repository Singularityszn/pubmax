import { expect, it } from "vitest";
import { dayDealsForVisit, offerSlots } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";
import { loadVenueAliasResolver } from "@/lib/venueAliases";

it("shows the Guinness Hatch on the Greek Street page reached from either map link", async () => {
  const aliases = await loadVenueAliasResolver();
  expect(aliases.status).toBe("ready");
  const owner = aliases.canonical("venue-uk-w279088481");
  expect(owner).toBe("venue-1tftr0s");
  const entries = publishedOffers.filter((pub) => aliases.canonical(pub.venueId) === owner);
  expect(entries.map((pub) => pub.venueId)).toEqual([owner]);

  const now = Date.parse("2026-12-29T17:00:00Z");
  const pub = entries[0]!;
  const hatch = dayDealsForVisit(pub, "2026-12-29", now);
  expect(hatch).toMatchObject([{
    title: "£4 Guinness pints",
    terms: expect.stringContaining("Excludes Guinness 0.0"),
    source: "https://www.simmonsbar.co.uk/venues/greek-street/",
  }]);
  expect(offerSlots(pub, "2026-12-29", now).some((slot) => slot.title === "£4 pints of lager")).toBe(true);
  expect(dayDealsForVisit(pub, "2026-12-31", now)).toEqual([]);

  const holborn = publishedOffers.find((entry) => entry.venueId === "venue-uk-n12507179079")!;
  expect(dayDealsForVisit(holborn, "2026-12-29", now)).toEqual([]);
});
