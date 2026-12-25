import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __resetPintDrops } from "@/lib/pintDrops";
import { importPubList } from "@/lib/pubListImport.server";
import { CLAUDE_MESSAGES_URL, claudeJsonResponse } from "@/__tests__/helpers/claudeWire";

const catalog = {
  curated: [{ id: "harp", name: "The Harp", area: "Covent Garden" }],
  national: [{ id: "bell", name: "The Blue Bell", area: "York" }],
};

beforeEach(() => {
  __resetPintDrops();
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  vi.stubEnv("PUB_PAL_CLAUDE_MODEL", "test-extraction");
  vi.stubEnv("SUPABASE_URL", "");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("PUBMAX_PAID_SPEND_BUDGET_PUB_LIST_IMPORT", "1000");
  vi.stubEnv("PUBMAX_ALERT_WEBHOOK_URL", "");
  vi.stubEnv("POSTHOG_KEY", "");
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "");
  vi.stubEnv("POSTHOG_PROJECT_TOKEN", "");
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("pub list import with the Claude fallback", () => {
  it("keeps deterministic results when the model budget is closed", async () => {
    vi.stubEnv("PUBMAX_PAID_SPEND_BUDGET_PUB_LIST_IMPORT", "0");
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No network allowed."));

    expect((await importPubList({ text: "The Harp" }, catalog)).items)
      .toMatchObject([{ state: "matched", venue: { id: "harp" } }]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([false, true])("reports no pasted input, source or output to PostHog when the provider fails: %s", async (fails) => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "phc_test");
    const text = "Try The Harp. Private message 987654.";
    const reports: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, options) => {
      if (String(url) !== CLAUDE_MESSAGES_URL) {
        reports.push(String(options?.body));
        return new Response();
      }
      if (fails) throw new Error(text);
      return claudeJsonResponse(
        '{"items":[{"name":"The Harp","areaHint":""}]}',
        "end_turn",
        { input_tokens: 100, output_tokens: 20 },
      );
    });

    await importPubList({ text, sourceUrl: "https://www.instagram.com/@private" }, catalog);
    await vi.waitFor(() => expect(reports).toHaveLength(1));

    const report = JSON.parse(reports[0]!);
    expect(report.event).toBe("$ai_generation");
    expect(report.properties.route).toBe("api/pub-list-import");
    expect(reports[0]).not.toContain("Private message");
    expect(reports[0]).not.toContain("The Harp");
    expect(reports[0]).not.toContain("instagram.com");
    if (fails) expect(report.properties.$ai_is_error).toBe(true);
    else expect(report.properties.$ai_total_tokens).toBe(120);
  });
});
