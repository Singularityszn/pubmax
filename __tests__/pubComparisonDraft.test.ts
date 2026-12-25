import { describe, expect, it } from "vitest";
import { readComparisonDraft, saveComparisonDraft } from "@/lib/pubComparisonDraft";

function storage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); } };
}
const request = { venueIds: ["venue-a", "venue-b"], order: [{ category: "beer" as const, drinkLabel: "Guinness", serving: "pint", quantity: 2 }], meetingPointId: "big-ben" };

describe("comparison return", () => {
  it("does not restore another account's choices", () => {
    const store = storage(); saveComparisonDraft(request, "account-a", store, 1000);
    expect(readComparisonDraft("account-b", store, 2000)).toBeNull();
    expect(readComparisonDraft("account-a", store, 2000)).toBeNull();
  });
});
