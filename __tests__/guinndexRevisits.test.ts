import { expect, it } from "vitest";
import { guinndexFacts } from "@/lib/harvest/guinndex";
import { listingPackRows } from "@/lib/harvest/listingPackRows";

const original = {
  venueId: "venue-a", venueName: "The Bell", sourceUrl: "https://guinndex.co.uk/pub/the-bell",
  priceGbp: 6.5, drinkLabel: "Guinness", servingSize: "Pint", priceSource: "ai_call",
  dateBasis: "read", observedAt: "2026-12-01T19:00:00.000Z",
};
const next = {
  venueId: original.venueId, sourceUrl: original.sourceUrl, priceGbp: 6.9, drinkLabel: "Guinness",
  servingSize: "Pint", priceSource: "crowdsourced", observedAt: "2026-12-15T19:00:00.000Z",
  readAt: "2026-12-26T12:00:00.000Z",
};
const full = { sourceId: "guinndex-uk", readAt: "2026-12-05T12:00:00.000Z", rows: [original] };
const revisit = { sourceId: full.sourceId, readAt: next.readAt, rows: [next] };

it("accepts a later dated pint on the same page and preserves the original owner", () => {
  const [updated] = guinndexFacts(full, revisit);
  expect(updated?.fact).toEqual({
    ...original, priceGbp: next.priceGbp, priceSource: next.priceSource, observedAt: next.observedAt, dateBasis: undefined,
  });
  expect(updated?.fact).not.toHaveProperty("dateBasis");
  expect(updated?.pack.readAt).toBe(next.readAt);
  expect(original.dateBasis).toBe("read");
  expect(listingPackRows<typeof original | typeof next>(full, revisit)).toEqual([original]);
});

it("keeps the full read when the revisit has no new evidence or changes scope", () => {
  const unchanged = [{ fact: original, pack: full }];
  for (const patch of [
    { sourceUrl: "https://guinndex.co.uk/pub/another" }, { venueId: "venue-b" }, { dateBasis: "read" },
    { servingSize: "Half pint" }, { drinkLabel: "Other" }, { priceSource: "placeholder" },
    { observedAt: original.observedAt }, { observedAt: "2026-12-26T12:00:00.001Z" },
    { readAt: "2026-12-13T16:00:00.000Z" }, { readAt: "2026-12-29T16:00:00.000Z" },
    { observedAt: "2026-11-31T15:00:00.000Z" }, { readAt: "unknown" }, { priceGbp: 7.001 }, { priceGbp: 0 },
  ]) expect(guinndexFacts(full, { ...revisit, rows: [{ ...next, ...patch }] })).toEqual(unchanged);
  expect(guinndexFacts(full, { ...revisit, sourceId: "another" })).toEqual(unchanged);
  expect(guinndexFacts(full, { ...revisit, rows: [next, { ...next, priceGbp: 7 }] })).toEqual(unchanged);
  const laterFull = { ...full, readAt: revisit.readAt };
  expect(guinndexFacts(laterFull, revisit)).toEqual([{ fact: original, pack: laterFull }]);
});

it("uses a later observation with the same amount without moving another pub's date", () => {
  const other = { ...original, venueId: "venue-c", sourceUrl: "https://guinndex.co.uk/pub/the-bell-north" };
  const current = { ...full, rows: [original, other] };
  const [updated, held] = guinndexFacts(current, { ...revisit, rows: [{ ...next, priceGbp: original.priceGbp }] });
  expect(updated?.fact.observedAt).toBe(next.observedAt);
  expect(held?.fact).toBe(other);
  expect(held?.pack).toBe(current);
});
