import { expect, it } from "vitest";

import { ukHotelRows } from "@/scripts/lib/ukHotelRows.mjs";

it("keeps a shelter or a care unit out of hotel search, and a hotel or a travellers' hostel in", () => {
  const named = (tags: Record<string, string>) =>
    ukHotelRows([{ type: "node", id: 1, lat: 51.5, lon: -0.12, tags }], []).hotels.length;
  // Most shelters carry no tag that says so. Some carry only a plain name.
  for (const tags of [{ name: "Hostel for Women" }, { name: "Arc" }, { name: "Hope House", operator: "Saint Mungo's" }, { name: "YMCA" }] as Record<string, string>[]) {
    expect(named({ tourism: "hostel", ...tags }), tags.name).toBe(0);
  }
  expect(named({ tourism: "guest_house", name: "Hope Residential Home" })).toBe(0);
  expect(named({ tourism: "hotel", name: "Eyre House", note: "Rented to the government for asylum seekers" })).toBe(0);
  expect(named({ tourism: "hostel", name: "Oban Backpackers" })).toBe(1);
  expect(named({ tourism: "hotel", name: "Kimpton Clocktower Hotel", alt_name: "Refuge Building" })).toBe(1);
});
