import { afterEach, describe, expect, it, vi } from "vitest";
import { defined } from "@/__tests__/helpers/defined";

describe("PostHog AI generation capture", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
    delete process.env.POSTHOG_PROJECT_API_KEY;
    delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
  });

  it("sends metadata only on $ai_generation", async () => {
    process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = "phc_test";
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
    const { capturePosthogAiGeneration } = await import("@/lib/posthog/posthogAiCapture");
    capturePosthogAiGeneration({
      route: "api/heritage",
      model: "anthropic/claude-sonnet-4-5",
      provider: "openrouter",
      latencyMs: 250,
      promptTokens: 10,
      completionTokens: 20,
      totalTokens: 30,
    });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = JSON.parse(String(defined(fetchMock.mock.calls[0])[1]?.body));
    expect(body.event).toBe("$ai_generation");
    expect(body.properties.$ai_model).toBe("anthropic/claude-sonnet-4-5");
    expect(body.properties.$ai_input_tokens).toBe(10);
    expect(body.properties.$ai_input).toBeUndefined();
    expect(body.properties.$ai_output).toBeUndefined();
  });

  it("sends the provider's own cost and keeps Anthropic cache tokens out of the input count", async () => {
    process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = "phc_test";
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
    const { capturePosthogAiGeneration } = await import("@/lib/posthog/posthogAiCapture");
    capturePosthogAiGeneration({
      route: "api/board-reads",
      model: "anthropic/claude-sonnet-4-5",
      provider: "openrouter",
      latencyMs: 1200,
      promptTokens: 900,
      completionTokens: 80,
      costUsd: 0.0041,
    });
    capturePosthogAiGeneration({
      route: "api/pub-pal/chat",
      model: "claude-haiku-5-5",
      provider: "anthropic",
      latencyMs: 800,
      promptTokens: 1_000,
      cacheReadInputTokens: 700,
      cacheCreationInputTokens: 200,
      completionTokens: 40,
    });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const [board, pal] = fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).properties);
    expect(board).toMatchObject({ $ai_total_cost_usd: 0.0041, $ai_input_tokens: 900, $ai_latency: 1.2 });
    expect(pal).toMatchObject({
      $ai_input_tokens: 100,
      $ai_cache_read_input_tokens: 700,
      $ai_cache_creation_input_tokens: 200,
      $ai_output_tokens: 40,
    });
    expect(pal).not.toHaveProperty("$ai_total_cost_usd");
  });
});
