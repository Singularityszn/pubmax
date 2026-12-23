// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import VibesPostSheet from "@/components/plan/VibesPostSheet";
import type { PlanState } from "@/lib/plan";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const post = vi.hoisted(() => vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => Response.json({ error: "No." }, { status: 409 })));
vi.mock("@/lib/authedFetch", () => ({ authedActionFetch: post, authedFetch: vi.fn() }));
vi.mock("@/components/auth/authContext", () => ({ useAuth: () => ({ handle: "jo" }) }));
vi.mock("@/components/plan/usePlanActionAccount", () => ({ usePlanActionAccount: () => () => true }));
vi.mock("@/components/profile/useOpenToNewPeople", () => ({ useOpenToNewPeople: () => false }));

const state = {
  plan: { id: "60000000-0000-4000-8000-000000000001", title: "Quiz night", startTime: new Date(Date.now() + 86_400_000).toISOString() },
  stops: [{ venueId: "venue-a", venueName: "The First", position: 0 }],
  crew: [{ name: "Jo" }, { name: "Sam" }, { name: "Priya" }, { name: "Finn" }],
} as unknown as PlanState;

afterEach(() => vi.unstubAllGlobals());

it("publishes nothing until the host posts, then offers exactly the places shown", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { this.open = false; };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<VibesPostSheet state={state} places={2} quiz onClose={() => undefined} />));
  const button = [...host.querySelectorAll("button")].find((item) => item.textContent === "Post 2 places in Vibes")!;

  await act(async () => button.click());
  expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/Add one line/);
  expect(post).not.toHaveBeenCalled();

  const message = host.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(message, "Got one right.");
    message.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => button.click());
  await act(async () => button.click());
  const sent = post.mock.calls.map(([, init]) => ({ key: (init.headers as Record<string, string>)["idempotency-key"], ...JSON.parse(String(init.body)) }));
  expect(sent[0]).toMatchObject({ capacity: 6, meetingVenueId: "venue-a", description: "Got one right." });
  expect(sent[1]?.key).toBe(sent[0]?.key);
  await act(async () => root.unmount());
});
