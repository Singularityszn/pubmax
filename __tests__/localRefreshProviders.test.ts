import { describe, expect, it, vi } from "vitest";

import {
  fetchRefreshPage,
  fetchTinyfishPage,
} from "../scripts/lib/localRefreshProviders.mjs";

describe("local refresh provider response contracts", () => {
  it.each([
    {
      job: "plain-page" as const,
      environment: { TAVILY_API_KEY: "secret-value" },
      provider: "tavily",
      fetchImpl: vi.fn().mockResolvedValue(
        Response.json({
          results: [{ raw_content: "## Drinks\n\nLager £6.20" }],
          failed_results: [],
        }),
      ),
      renderBrowserPage: undefined,
    },
    {
      job: "rendered-menu" as const,
      environment: { BROWSERBASE_API_KEY: "secret-value" },
      provider: "browserbase",
      fetchImpl: vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ connectUrl: "wss://browser.example/session" }), {
          status: 201,
        }),
      ),
      renderBrowserPage: vi.fn().mockResolvedValue({
        markdown: "## Drinks\n\nLager £6.20",
        links: [],
      }),
    },
  ])("fails closed when $provider omits the resolved final URL", async (fixture) => {
    await expect(
      fetchRefreshPage({
        job: fixture.job,
        url: "https://example.com/menu",
        environment: fixture.environment,
        fetchImpl: fixture.fetchImpl,
        ...(fixture.renderBrowserPage
          ? { renderBrowserPage: fixture.renderBrowserPage }
          : {}),
      }),
    ).rejects.toMatchObject({
      provider: fixture.provider,
      message: `${fixture.provider} returned no resolved final URL for https://example.com/menu`,
    });
  });

  it("does not turn an empty or failed extraction into an honest zero-row page", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      Response.json({
        results: [],
        failed_results: [{ url: "https://example.com/menu", error: "blocked" }],
      }),
    );

    await expect(
      fetchRefreshPage({
        job: "plain-page",
        url: "https://example.com/menu",
        environment: { TAVILY_API_KEY: "secret-value" },
        fetchImpl,
      }),
    ).rejects.toThrow("tavily could not extract https://example.com/menu: blocked");
  });
});

describe("TinyFish fetch", () => {
  const answer = (body: unknown) => async () => new Response(JSON.stringify(body), { status: 200 });

  it.each([null, undefined, ""])("rejects menu text without a resolved landing: %s", async (final_url) => {
    await expect(fetchTinyfishPage({
      url: "https://pub.example/drinks",
      environment: { TINYFISH_API_KEY: "key" },
      fetchImpl: answer({ results: [{ url: "https://pub.example/drinks", final_url, text: "Guinness £6" }], errors: [] }),
    })).rejects.toThrow("tinyfish returned no resolved final URL");
  });
});
