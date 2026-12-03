import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({
  rivalry: vi.fn(async () => [{ city: "London" }]),
  heritage: vi.fn(async () => [{ id: "crawl-1" }]),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
}));

vi.mock("@/lib/cityRivalry", () => ({
  buildCityRivalrySnapshot: reads.rivalry,
}));

vi.mock("@/lib/heritageCrawls", () => ({
  loadHeritageCrawls: reads.heritage,
}));

vi.mock("@/app/social/SocialPageClient", () => ({
  default: ({ rivalry, heritageCrawls }: { rivalry: unknown[]; heritageCrawls: unknown[] }) =>
    createElement("output", null, JSON.stringify({ rivalry, heritageCrawls })),
}));

import SocialPage from "@/app/social/page";

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv("PUBMAX_SOCIAL_FRIENDS_LAUNCH", "0");
});

async function renderPage(search: Record<string, string> = {}): Promise<string> {
  const element = await SocialPage({ searchParams: Promise.resolve(search) });
  return renderToStaticMarkup(element);
}

describe("Social server rollback boundary", () => {
  it("loads public discovery data during a Social rollback", async () => {
    const html = await renderPage({ tab: "discover" });

    expect(reads.rivalry).toHaveBeenCalled();
    expect(reads.heritage).toHaveBeenCalled();
    expect(html).toContain("London");
    expect(html).toContain("crawl-1");
  });
});
