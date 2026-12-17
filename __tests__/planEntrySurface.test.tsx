import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/nav/SiteNav", () => ({
  default: () => createElement("nav"),
}));

vi.mock("@/components/plan/PlanComposer", () => ({
  default: () => createElement("form"),
}));


// The pub return needs the app router. Here it passes the planner through,
// so the count is of the page's own entry owners.
vi.mock("@/components/plan/PlanPubReturn", () => ({
  default: ({ children }: { children: unknown }) => children,
  PlanOpening: () => null,
}));

vi.mock("@/app/plan/planStarter.server", () => ({ prerenderedPlanStarter: async () => null }));

import NewPlanPage from "@/app/plan/page";

describe("new plan entry surface", () => {
  it("renders one planner entry owner", async () => {
    const stream = await renderToReadableStream(await NewPlanPage());
    await stream.allReady;
    const markup = await new Response(stream).text();

    expect(markup.match(/<form(?:\s|>)/g) ?? []).toHaveLength(1);
  });
});
