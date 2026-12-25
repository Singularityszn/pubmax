import { describe, expect, it } from "vitest";

import { venueAcceptUrl, venueMapUrl } from "@/lib/venueMapUrl";
import { consumeTableRequestIntent } from "@/lib/tableRequestIntent";

describe("table request map handoff", () => {
  it("consumes only the table parameter once for the named venue", () => {
    const arrival = "?sel=pub&table=8&drink=beer";
    expect(consumeTableRequestIntent(arrival, "other", true)).toBeNull();
    const consumed = consumeTableRequestIntent(arrival, "pub", true);
    expect(consumed).toEqual({ partySize: 8, search: "sel=pub&drink=beer" });
    expect(consumeTableRequestIntent(consumed!.search, "pub", true)).toBeNull();
    expect(consumeTableRequestIntent("?table=8", "pub", true)).toBeNull();
  });
});

// The "see this pub on the map" contract: the link must carry ?sel=<id> so the
// map selects the venue AND centres the camera on load (PubMapCanvas honours
// sel via the selectedPresent deep-link fix). City-prefixed ids route to their
// city's map path; London ids use the bare /map.
describe("venueMapUrl", () => {
  it("emits a /map link carrying sel=<id>", () => {
    const url = venueMapUrl("the-dove-hammersmith");
    expect(url).toContain("/map");
    expect(url).toContain("sel=the-dove-hammersmith");
  });
});

// The EXPLICIT-acceptance link (§4.6): unlike the browse link it also carries
// accept=1 (this person committed to the Venue) and a fixed src so the Map never
// guesses the acceptance origin.
describe("venueAcceptUrl", () => {
  it("adds accept=1 and the fixed source alongside sel", () => {
    const query = venueAcceptUrl("the-dove-hammersmith", "near").split("?")[1] ?? "";
    const params = new URLSearchParams(query);
    expect(params.get("sel")).toBe("the-dove-hammersmith");
    expect(params.get("accept")).toBe("1");
    expect(params.get("src")).toBe("near");
  });
});
