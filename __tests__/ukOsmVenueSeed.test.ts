// The UK-wide OSM venue taxonomy: what it claims, what it refuses to claim, and
// that the widened venue vocabulary leaves every pub surface exactly as it was.
//
// The rule under test is that a row exists because OSM STATES the thing. A
// restaurant is not a drinking venue and a fast-food counter is not a night
// venue, so both are taken only where a tag says otherwise; nothing is inferred
// from a name, a chain or a postcode.

import { describe, expect, it } from "vitest";

import {
  withoutContactTags,
} from "../scripts/lib/osmPubNormalizer.mjs";
import {
  ALCOHOLIC_DRINK_KEYS,
  buildUkVenueQuery,
  classifyVenueTags,
  statesAlcohol,
} from "../scripts/lib/ukOsmVenueSeed.mjs";

const LONDON_CELL: [number, number, number, number] = [50.8, -0.7, 51.8, 0.3];

function node(id: number, tags: Record<string, string>) {
  return { type: "node", id, lat: 51.5, lon: -0.1, tags };
}

describe("UK venue taxonomy", () => {
  it("takes a restaurant only where OSM states alcohol", () => {
    expect(classifyVenueTags({ amenity: "restaurant", name: "Plain" })).toBeNull();
    expect(classifyVenueTags({ amenity: "restaurant", bar: "yes" })?.key).toBe("restaurant_bar");
    expect(classifyVenueTags({ amenity: "restaurant", real_ale: "yes" })?.key).toBe("restaurant_bar");
    expect(classifyVenueTags({ amenity: "restaurant", alcohol: "yes" })?.key).toBe("restaurant_bar");
    expect(classifyVenueTags({ amenity: "restaurant", alcohol: "served" })?.kind).toBe("restaurant");
    expect(classifyVenueTags({ amenity: "restaurant", "drink:wine": "served" })?.key).toBe(
      "restaurant_bar",
    );
    expect(classifyVenueTags({ amenity: "restaurant", "drink:beer": "draught" })?.key).toBe(
      "restaurant_bar",
    );
    expect(classifyVenueTags({ amenity: "restaurant", drink: "wine" })?.key).toBe("restaurant_bar");
    expect(classifyVenueTags({ amenity: "restaurant", bar: "no" })).toBeNull();
    expect(classifyVenueTags({ amenity: "restaurant", alcohol: "no" })).toBeNull();
    expect(classifyVenueTags({ amenity: "restaurant", "drink:coffee": "yes" })).toBeNull();
    expect(classifyVenueTags({ amenity: "restaurant", "drink:beer": "served;bottled" })?.key).toBe(
      "restaurant_bar",
    );
    expect(classifyVenueTags({ amenity: "restaurant", "drink:beer": "no;served" })?.key).toBe(
      "restaurant_bar",
    );
    expect(classifyVenueTags({ amenity: "restaurant", "drink:beer": "served; bottled" })?.key).toBe(
      "restaurant_bar",
    );
    expect(classifyVenueTags({ amenity: "restaurant", "drink:beer": "no" })).toBeNull();
    expect(classifyVenueTags({ amenity: "restaurant", "drink:beer": "retail" })).toBeNull();
    expect(classifyVenueTags({ amenity: "restaurant", "drink:beer": "no;retail" })).toBeNull();
    expect(classifyVenueTags({ amenity: "restaurant", "drink:beer": "notserved" })).toBeNull();
    expect(classifyVenueTags({ amenity: "restaurant", drink: "coffee" })).toBeNull();
    expect(classifyVenueTags({ amenity: "restaurant", opening_hours: "24/7" })).toBeNull();
    expect(statesAlcohol({ "drink:coffee": "yes", "drink:tea": "yes" })).toBe(false);
  });

  it("asks Overpass for every alcoholic drink key and no non-alcoholic one", () => {
    const query = buildUkVenueQuery(LONDON_CELL, "drink");
    expect(query).toContain('node["amenity"="nightclub"](50.8');
    expect(query).toContain('node["amenity"="music_venue"](50.8');
    expect(query).toContain('node["club"]["bar"="yes"](50.8');
    expect(query).toContain('node["amenity"="casino"]["alcohol"~"^(yes|served)$"](50.8');
    expect(query).not.toContain("drink:coffee");
    expect(query).toContain('"^([^;]*;)* *(yes|served|draught|bottled) *(;.*)?$"');
    for (const key of ALCOHOLIC_DRINK_KEYS) expect(query).toContain(key);
  });
});

describe("UK venue normalization", () => {
  it("drops phone, email and similar contact tags from an Overpass response", () => {
    const raw = withoutContactTags({
      elements: [node(3, {
        amenity: "pub", name: "The Quiet Arms", website: "https://example.test",
        phone: "+44 20 7000 0000", "contact:email": "a@example.test", "phone:mobile": "07700 900000",
        "source:phone": "survey", fax: "020 7000 0001", "contact:whatsapp": "+447700900000",
        "contact:facebook": "https://facebook.example/quiet",
      })],
    });
    expect(raw.elements[0]?.tags).toEqual({
      amenity: "pub", name: "The Quiet Arms", website: "https://example.test",
      "contact:facebook": "https://facebook.example/quiet",
    });
  });
});
