
import { describe, expect, it } from "vitest";

import { readApiJson } from "@/lib/apiErrorMessage";

describe("readApiJson", () => {
  it("does not parse a plain-text server refusal", async () => {
    const body = await readApiJson(
      new Response("Internal Server Error", {
        status: 500,
        headers: { "content-type": "text/plain" },
      }),
    );

    expect(body).toBeNull();
  });

  it("keeps structured JSON refusal details for product copy", async () => {
    const body = await readApiJson(
      new Response(JSON.stringify({ error: "Plan saving is temporarily unavailable. Try again." }), {
        status: 503,
        headers: { "content-type": "application/json" },
      }),
    );

    expect(body).toEqual({ error: "Plan saving is temporarily unavailable. Try again." });
  });

  it("ignores malformed JSON instead of exposing parser text", async () => {
    const body = await readApiJson(
      new Response("{not-json", {
        status: 503,
        headers: { "content-type": "application/json" },
      }),
    );

    expect(body).toBeNull();
  });
});
