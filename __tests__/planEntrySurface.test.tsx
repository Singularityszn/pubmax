import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/nav/SiteNav", () => ({
  default: () => createElement("nav"),
}));

vi.mock("@/components/plan/PlanComposerEntry", () => ({
  default: () => createElement("form"),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/app/plan/planStarter.server", () => ({ prerenderedPlanStarter: async () => null }));

import NewPlanPage from "@/app/plan/page";

describe("new plan entry surface", () => {
  it("carries one planner form in the prerendered document", async () => {
    const stream = await renderToReadableStream(await NewPlanPage());
    await stream.allReady;
    const markup = await new Response(stream).text();

    expect(markup.match(/<form(?:\s|>)/g) ?? []).toHaveLength(1);
  });
});
