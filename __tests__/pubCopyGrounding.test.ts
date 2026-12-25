import { describe, expect, it } from "vitest";

import { validateVenueRecordCopy } from "@/lib/venueRecordCopy";
import { judgeResults, type Draft } from "../scripts/lib/pubCopyGrounding";

const draft: Draft = { venueId: "fixture", borough: "Hackney", supportedTags: ["Cocktails"],
  description: "This pub serves cocktails.", vibeTags: ["Cocktails"] };
const verdict = { venueId: draft.venueId, verdict: "SUPPORTED", claims:
  [draft.description, ...draft.vibeTags].map((phrase) => ({ phrase, verdict: "SUPPORTED", offendingPhrase: "" })) };
const body = (rows: unknown[], finishReason = "STOP") => ({ candidates: [{ finishReason,
  content: { parts: [{ text: JSON.stringify({ rows }) }] } }] });

describe("independent pub copy grounding judge", () => {
  it("requires evidence bound to the exact draft and stored facts at runtime", () => {
    const [entry] = judgeResults(body([verdict]), [draft]);
    expect(validateVenueRecordCopy(draft, entry)).toEqual({description: draft.description, vibeTags: draft.vibeTags});
    expect(validateVenueRecordCopy(draft, draft)).toBeNull();
    expect(validateVenueRecordCopy(draft, {...entry, description: "This pub has cocktails and sandwiches."})).toBeNull();
    expect(validateVenueRecordCopy({...draft, borough: "Camden"}, entry)).toBeNull();
    expect(validateVenueRecordCopy({...draft, supportedTags: []}, entry)).toBeNull();
  });

  it("fails closed on contradictions, missing claim coverage, duplicates and truncation", () => {
    for (const rows of [[], [verdict, verdict], [{...verdict, claims: []}],
      [{...verdict, claims: [{phrase: "cocktails", verdict: "SUPPORTED", offendingPhrase: ""}]}],
      [{...verdict, claims: [{phrase: draft.description, verdict: "UNSUPPORTED", offendingPhrase: "pub"}]}],
      [{...verdict, claims: [{phrase: "Invented quote", verdict: "SUPPORTED", offendingPhrase: ""}]}],
      [{...verdict, verdict: "UNSUPPORTED"}],
    ]) expect(judgeResults(body(rows), [draft])).toEqual([]);
    expect(judgeResults(body([verdict], "MAX_TOKENS"), [draft])).toEqual([]);
    expect(judgeResults({candidates: [{finishReason: "STOP", content: {parts: [{text: "{"}]}}]}, [draft])).toEqual([]);
  });
});
