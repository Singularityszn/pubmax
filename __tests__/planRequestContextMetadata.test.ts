import { expect, it } from "vitest";
import { parsePlanDraft, readPlanDraftEnvelope, writePlanDraftEnvelope } from "@/lib/planDraft";
import { createPlanIntakeDraft, readPlanIntakeDraftWithMetadata, writePlanIntakeDraft } from "@/lib/planIntake";
import { recoverPlanDrafts } from "@/lib/planDraftArbitration";

const NOW = Date.parse("2026-11-03T12:00:00.000Z");
const DRAFT = { title: "Night", creatorName: "Captain", startTime: "", conciergeQuery: "Clapham tonight", stops: [{ key: 1, venueId: "pub-a", venueName: "Pub A" }], routeReference: null };
function storage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; }, clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); },
    removeItem: (key) => { values.delete(key); }, key: (index) => [...values.keys()][index] ?? null,
  };
}

it("restores actual wizard inputs from the winning Session request after a cosmetic edit", () => {
  const session = storage();
  const local = storage();
  const requestIntake = createPlanIntakeDraft();
  requestIntake.answers.groupSize = 6;
  requestIntake.answers.accessibilityNeeds = ["step-free"];
  writePlanIntakeDraft(requestIntake, local, NOW - 1000, null);
  writePlanDraftEnvelope({ ...DRAFT, requestIntake, explicitNightContext: { zeroProof: true } }, "manual", session, NOW);
  const plan = readPlanDraftEnvelope(session, NOW)!;
  const recovered = recoverPlanDrafts({ plan, legacyDraft: parsePlanDraft(session.getItem("pubmaxx:plan-draft:v1"), NOW),
    intake: readPlanIntakeDraftWithMetadata(local, NOW), route: null });
  expect(recovered.intakeDraft).toMatchObject({ savedAt: new Date(NOW).toISOString(), draft: {
    answers: { groupSize: 6, accessibilityNeeds: ["step-free"] },
  } });
  expect(recovered.intent.explicitNightContext).toEqual({ zeroProof: true });
});
