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

it("refreshes a stale story review and uses the new revision while retaining two-field post decisions", async () => {
  // The HTTP contract supplies the revision reviewed by the moderator, then refuses an outdated decision.
  let changed = false;
  let storyApproved = false;
  let videoApproved = false;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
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
      if (body.postId === "post-a" && body.decision === "approved" && Object.keys(body).length === 2) {
        videoApproved = true;
        return Response.json({ ok: true });
      }
      return Response.json({ code: "INVALID_REQUEST" }, { status: 400 });
    }
    if (url.endsWith("?queue=stories")) return Response.json({ stories: storyApproved ? [] : [{
      id: "story-a", kind: "photo", caption: "A pub story", created_at: "2026-12-02T00:00:00Z",
      reported: changed, review_revision: changed ? 2 : 0,
    }] });
    return Response.json({ videos: videoApproved ? [] : [{
      postId: "post-a", contentType: "video/mp4", byteSize: 1024, createdAt: "2026-12-02T00:00:00Z", hasPoster: false,
    }] });
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(SocialVideoModeration)));
  const approve = async (id: string) => {
    const card = [...host!.querySelectorAll("article")].find((article) => article.textContent?.includes(id));
    const button = [...(card?.querySelectorAll("button") ?? [])].find((control) => control.textContent === "Approve");
    expect(button).toBeDefined();
    await act(async () => button!.click());
  };
  await approve("story-a");
  expect(host.textContent).toContain("Reported");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("changed");
  expect(host.textContent).toContain("Post post-a");
  await approve("story-a");
  expect(host.textContent).toContain("No Social stories awaiting review");
  await approve("post-a");
  expect(host.textContent).toContain("No Social videos awaiting review");
});
