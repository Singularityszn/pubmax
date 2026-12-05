// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("next/image", () => ({ default: (props: Record<string, unknown>) => createElement("img", props) }));

import SocialVideoModeration from "@/app/admin/SocialVideoModeration";

let root: Root | undefined;
let host: HTMLDivElement | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  vi.unstubAllGlobals();
});

it("refreshes a stale story report before closing it", async () => {
  // The HTTP contract supplies the revision reviewed by the moderator, then refuses an outdated decision.
  let changed = false;
  let storyApproved = false;
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      if (body.storyId === "story-a") {
        if (body.expectedRevision === 0) {
          changed = true;
          return Response.json({ code: "CONFLICT" }, { status: 409 });
        }
        if (changed && body.expectedRevision === 2 && body.decision === "approved") {
          storyApproved = true;
          return Response.json({ ok: true });
        }
      }
      return Response.json({ code: "INVALID_REQUEST" }, { status: 400 });
    }
    return Response.json({ stories: storyApproved ? [] : [{
      id: "story-a", kind: "photo", caption: "A pub story", created_at: "2026-12-02T00:00:00Z",
      review_revision: changed ? 2 : 0,
    }] });
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(SocialVideoModeration)));
  const approve = async (id: string) => {
    const card = [...host!.querySelectorAll("article")].find((article) => article.textContent?.includes(id));
    const button = [...(card?.querySelectorAll("button") ?? [])].find((control) => control.textContent === "Close report");
    expect(button).toBeDefined();
    await act(async () => button!.click());
  };
  await approve("story-a");
  expect(host.textContent).toContain("Reported");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("changed");
  await approve("story-a");
  expect(host.textContent).toContain("No reported Social stories");
});
