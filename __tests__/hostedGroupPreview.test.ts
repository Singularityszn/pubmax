import { expect, it } from "vitest";
import { feedbackSummary, formTables, groupPrompt, reviewOffer } from "@/lib/hostedGroupPreview";

const session = { id: "fri", seats: 3, stepFree: true, sheltered: true, zeroProof: true };
const base = {
  id: "a", consented: true, sessions: ["fri"], excluded: [] as string[], interests: ["food"],
  accessibilityRequired: true, weatherShelterRequired: false, zeroProof: false,
};
const a = base;
const b = { ...base, id: "b", interests: ["walks"] };
const c = { ...base, id: "c", excluded: ["b"] };

it("withdraws before grouping and drops private fields from the table list", () => {
  const withdrawn = { ...b, consented: false };
  expect(formTables([session], [a, b, withdrawn, c])).toEqual({
    tables: [{ sessionId: "fri", members: ["a", "c"] }], unmatched: [],
  });
});

it("respects both sides of exclusions, access, duplicate entries and capacity", () => {
  const match = formTables([session], [a, b, c, a]);
  expect(match.tables).toEqual([{ sessionId: "fri", members: ["a", "c"] }]);
  expect(match.unmatched).toEqual([{ id: "b", reason: "no-compatible-group" }]);
  expect(formTables([{ ...session, stepFree: undefined }], [a, c]).tables).toHaveLength(0);
  expect(formTables([{ ...session, seats: 1 }], [a, c]).tables).toHaveLength(0);
  expect(formTables([session], [a, { ...base, id: "b", sessions: ["sat"] }]).tables).toHaveLength(0);
});

it("checks consent and expiry again before accepting a curator offer", () => {
  const pending = { kind: "review" } as const;
  const offered = reviewOffer(pending, { type: "offer", until: 110 }, 100, true);
  expect(reviewOffer(offered, { type: "accept" }, 110, true)).toEqual({ kind: "expired" });
  expect(reviewOffer(offered, { type: "accept" }, 109, false)).toEqual({ kind: "withdrawn" });
  expect(reviewOffer(offered, { type: "accept" }, 109, true)).toEqual({ kind: "accepted" });
  expect(reviewOffer({ kind: "declined" }, { type: "appeal" }, 109, true)).toEqual({ kind: "review" });
});

it("skips a conversation prompt or exits without recording an answer", () => {
  expect(groupPrompt(0, "next")).not.toEqual(groupPrompt(0, "show"));
  expect(groupPrompt(0, "exit")).toBeNull();
});

it("suppresses small feedback groups and withdrawn responses", () => {
  const votes = ["a", "b", "c", "d", "e"].map((id) => ({ id, theme: "timing" as const, consented: true }));
  expect(feedbackSummary(votes)).toEqual({ timing: 5 });
  expect(feedbackSummary([...votes, { ...votes[0]!, consented: false }])).toBeNull();
  expect(feedbackSummary([...votes.slice(0, 4), { id: "e", theme: "place", consented: true }])).toEqual({ timing: 4 });
});
