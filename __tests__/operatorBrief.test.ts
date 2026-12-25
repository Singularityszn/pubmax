import { expect, it } from "vitest";
import { operatorBrief } from "@/lib/operatorBrief";
import { ANON_HANDLE_LABEL } from "@/lib/pintDropShared";

const now = Date.parse("2026-03-29T23:30:00Z"); // Monday in London after the clock change.

it("uses the latest answer per contributor per topic, hides small samples and excludes private text", () => {
  const base = { visitedAt: "2026-03-03", serviceWait: "long", seating: null, noise: null,
    note: "private text", handle: "one" } as const;
  const reports = ["one", "two", "three", "four"].map((handle) => ({ ...base, handle }));
  const recent = [
    { ...base, visitedAt: "2026-03-29", serviceWait: "quick", seating: "tight" },
    { ...base, handle: ANON_HANDLE_LABEL },
    { ...base, handle: "past", visitedAt: "2026-03-02" },
    { ...base, handle: "future", visitedAt: "2026-03-31" },
    ...reports,
  ] as const;
  expect(operatorBrief([], recent, now).feedback).toEqual([]);
  expect(operatorBrief([], [...recent, { ...base, handle: "five" }], now).feedback)
    .toEqual([{ topic: "serviceWait", answers: 5, count: 4 }]);
});
