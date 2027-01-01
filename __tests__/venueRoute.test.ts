import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import { GET } from "@/app/api/venue/[id]/route";
import {
  resetVenueDetailCachesForTests,
  setVenueDetailIndexFileForTests,
  setVenueDetailRowsFileForTests,
} from "@/lib/venueDetailIndex";
import { resetVenueAliasesForTests } from "@/lib/venueAliases";
import { resetUkPriceBundleForTests } from "@/lib/ukPriceBundle.server";
import type { SlimVenue } from "@/lib/venuesSlim";
import { defined } from "@/__tests__/helpers/defined";

const ROOT = path.resolve(__dirname, "..");
const SLIM_PATH = path.join(ROOT, "public", "data", "venues_slim.json");
const slimPayload = JSON.parse(readFileSync(SLIM_PATH, "utf8")) as { rows?: SlimVenue[] };
const slim = slimPayload.rows ?? [];

function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  resetVenueDetailCachesForTests();
  resetVenueAliasesForTests();
  resetUkPriceBundleForTests();
});

describe("GET /api/venue/[id]", () => {
  it("answers a pub that left the map as not found, unless the reader asks to name it", async () => {
    // The Duck, Birmingham: retired in public/data/cities/venue_id_aliases.json.
    const id = "venue-bhm-17j3xm7";
    const plain = await GET(new Request(`http://localhost/api/venue/${id}`), ctx(id));
    expect(plain.status).toBe(404);

    const named = await GET(
      new Request(`http://localhost/api/venue/${id}?include_retired=1`),
      ctx(id),
    );
    expect(named.status).toBe(200);
    const body = (await named.json()) as { venue: { name: string; retired?: boolean } };
    expect(body.venue).toMatchObject({ name: "The Duck", retired: true });
  });

  it("returns full detail for a slim venue id", async () => {
    const seed = slim.find((venue) => venue.id === "venue-16pnwmm") ?? slim[0];
    const res = await GET(new Request(`http://localhost/api/venue/${defined(seed).id}`), ctx(defined(seed).id));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.venue.id).toBe(defined(seed).id);
    expect(body.venue.name).toBe(defined(seed).name);
    expect(Array.isArray(body.venue.prices)).toBe(true);
    expect(body.venue.prices.length).toBeGreaterThan(0);
    expect(body.venue.address.length).toBeGreaterThan(0);
    const manifest = JSON.parse(readFileSync(path.join(ROOT, "data", "generated", "venue_detail_index.json"), "utf8")) as { priceDatasetDigest: string };
    expect(body.priceDatasetDigest).toBe(manifest.priceDatasetDigest);
  });

  it("prices a shared stop from its own pint before the map cell arrives", async () => {
    const id = "venue-1vle947";
    const pin = defined(slim.find((row) => row.id === id));
    expect(pin.bundlePint).toBe(true);
    const response = await GET(new Request(`http://localhost/api/venue/${id}`), ctx(id));
    const { venue } = await response.json();
    expect(venue).toMatchObject({
      id, bundlePint: true, measure: "pint",
      cheapestPrice: pin.cheapestPrice,
      cheapestPint: pin.cheapestPint,
      priceSource: pin.priceSource,
      priceObservedAt: pin.priceObservedAt,
      fairPint: pin.fairPint,
    });
  });

  // THE VENUE TRUTH CONTRACT ON THE WIRE (Astra finding F03). The response used
  // to carry four unvalidated contact columns per source row, all-false
  // amenities over blank columns, and a "likely" get-in over an unknown door.
  it("publishes the venue website and no pub phone, email or raw link columns", async () => {
    const res = await GET(
      new Request("http://localhost/api/venue/venue-p7p18j"),
      ctx("venue-p7p18j"),
    );
    const body = await res.json();
    expect(res.status).toBe(200);

    expect(body.venue).not.toHaveProperty("contacts");
    expect(body.venue.website).toBe("https://www.lsesu.com/social/three-tuns/");

    for (const row of body.venue.prices) {
      expect(row).not.toHaveProperty("phone_number");
      expect(row).not.toHaveProperty("email");
      expect(row).not.toHaveProperty("website");
      expect(row).not.toHaveProperty("booking_link");
    }
    // The app carries no pub phone, so nothing in the body is dialable.
    expect(JSON.stringify(body)).not.toContain("tel:");
  });

  it("will not say a group is likely to get in over an unknown door", async () => {
    const res = await GET(
      new Request("http://localhost/api/venue/venue-p7p18j?groupSize=2"),
      ctx("venue-p7p18j"),
    );
    const body = await res.json();
    // The route holds no opening hours and no door reports for any pub today,
    // so the honest answer is that we cannot say.
    expect(body.busyness.isOpen).toBe("unknown");
    expect(body.busyness.reportCount).toBe(0);
    expect(body.getIn.fit).toBe("unknown");
    expect(body.getIn.confidence).toBe("unknown");
    expect(body.getIn.label).toBe("Check before going");
    expect(body.getIn.reason).not.toContain("should get in fine");
  });

  it("returns 503 when a known venue cannot be checked", async () => {
    const seed = slim.find((venue) => venue.id === "venue-16pnwmm") ?? slim[0];
    // The generated manifest is a gitignored build artifact. Without one the
    // route takes the dev fallback and answers 200, so this case brings its own:
    // the manifest names the pub and the rows file it points at is gone.
    const dir = mkdtempSync(path.join(tmpdir(), "venue-route-"));
    const manifest = path.join(dir, "venue_detail_index.json");
    writeFileSync(
      manifest,
      JSON.stringify({
        version: 1,
        detailsFile: "venue_details.jsonl",
        count: 1,
        venues: { [defined(seed).id]: { offset: 0, length: 64 } },
      }),
    );
    setVenueDetailIndexFileForTests(manifest);
    setVenueDetailRowsFileForTests(path.join(dir, "venue_details.jsonl"));

    const res = await GET(new Request(`http://localhost/api/venue/${defined(seed).id}`), ctx(defined(seed).id));

    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toEqual({ error: "We couldn't load this place. Try again.", code: "UNAVAILABLE", retryable: true });
  });
});
