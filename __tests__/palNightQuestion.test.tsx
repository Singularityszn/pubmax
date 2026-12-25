// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const viewer = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => ({
    user: viewer.userId ? { id: viewer.userId } : null,
    loading: false,
    getCurrentUserId: () => viewer.userId,
  }),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/pal",
}));
const crew = vi.hoisted(() => ({
  token: "0123456789abcdef0123456789abcdef" as string | null,
  // When set, the token read waits on this until the test resolves it.
  pending: null as Promise<string | null> | null,
  outcome: "shared" as "shared" | "cancelled" | "whatsapp" | "failed",
  shared: [] as Array<{ title: string; text: string; url: string }>,
}));
vi.mock("@/lib/planInviteTokenClient", async (original) => ({
  ...await original<typeof import("@/lib/planInviteTokenClient")>(),
  ensurePlanInviteToken: async () => crew.pending ? await crew.pending : crew.token,
}));
vi.mock("@/lib/shareSheet", () => ({
  shareNightObject: async (input: { title: string; text: string; url: string }) => {
    crew.shared.push(input);
    return crew.outcome;
  },
}));

import PalNightQuestion from "@/components/pal/PalNightQuestion";
import { writeActivePlan } from "@/lib/activePlan";
import {
  PAL_NIGHT_CHOICES,
  PAL_NIGHT_QUESTION,
  writePalNightAnswer,
} from "@/lib/palNightQuestion";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// 19 October 2026 is British Summer Time, so London is UTC+1.
const LONDON_LATE = new Date("2026-10-19T22:30:00Z");

describe("the question on /pal", () => {
  let root: Root | null = null;
  let host: HTMLElement;

  async function render(muted = false) {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(createElement(PalNightQuestion, { muted, palName: "Ripley" })));
    await act(async () => { await Promise.resolve(); });
  }

  beforeEach(() => {
    window.localStorage.clear();
    sessionStorage.clear();
    viewer.userId = null;
    crew.token = "0123456789abcdef0123456789abcdef";
    crew.outcome = "shared";
    crew.shared = [];
    crew.pending = null;
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(LONDON_LATE);
  });
  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    host?.remove();
    vi.useRealTimers();
  });

  it("asks, and each answer opens a plan of that shape", async () => {
    await render();
    expect(host.textContent).toContain(PAL_NIGHT_QUESTION);
    const links = [...host.querySelectorAll<HTMLAnchorElement>("a.palChoice")];
    expect(links.map((link) => link.textContent)).toEqual([
      "Quiet pintTwo quiet pubs, on a budget",
      "Big one tonightFour lively pubs, on a budget",
      "Live and loudFour pubs with music or a lively crowd, on a budget",
    ]);
    expect(links.map((link) => new URL(link.href).searchParams.get("query"))).toEqual(PAL_NIGHT_CHOICES.map((choice) => choice.plan));
    expect(links.every((link) => new URL(link.href).pathname === "/plan")).toBe(true);
  });

  describe("Who's coming?", () => {
    const PLAN_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const whoButton = () => [...host.querySelectorAll("button")].find((button) => button.textContent === "Who's coming?");
    const whoLink = () => [...host.querySelectorAll<HTMLAnchorElement>("a")].find((link) => link.textContent === "Who's coming?");

    function tonightsPlan(role: "host" | "guest" | null = "host") {
      writeActivePlan({ id: PLAN_ID, ownerId: viewer.userId, startTime: new Date(LONDON_LATE.getTime() - 60 * 60_000).toISOString(), stopIndex: 0, role });
    }

    it("replaces tonight's link when another tab changes it", async () => {
      const { planInviteTokenEvent } = await import("@/lib/planInviteTokenClient");
      viewer.userId = "host";
      writePalNightAnswer(window.localStorage, "big", LONDON_LATE);
      tonightsPlan();
      await render();
      crew.token = "b".repeat(32);
      await act(async () => {
        window.dispatchEvent(new StorageEvent("storage", {
          storageArea: localStorage, key: planInviteTokenEvent(PLAN_ID), newValue: "rotated",
        }));
      });
      await act(async () => whoButton()!.click());
      expect(new URL(crew.shared[0]!.url).pathname).toBe("/invite/" + crew.token);
    });

    it("shares tonight's real crew link in the Pal's words", async () => {
      writePalNightAnswer(window.localStorage, "big", LONDON_LATE);
      tonightsPlan();
      await render();
      await act(async () => { await Promise.resolve(); });
      await act(async () => whoButton()!.click());
      expect(crew.shared).toHaveLength(1);
      expect(crew.shared[0]!.text).toBe("Ripley's got a plan for tonight. Can you make it?");
      // ONE LINK: the same public invite page every host share sends.
      expect(new URL(crew.shared[0]!.url).pathname).toBe("/invite/0123456789abcdef0123456789abcdef");
      expect(new URL(crew.shared[0]!.url).hash).toBe("");
      expect(host.textContent).toContain("Sent. Now they tap Going.");
      // With tonight's plan saved, Open the plan goes to it, never to a fresh one.
      const open = [...host.querySelectorAll<HTMLAnchorElement>("a")].find((link) => link.textContent === "Open the plan")!;
      expect(new URL(open.href).pathname).toBe(`/plan/${PLAN_ID}`);
      expect(new URL(open.href).search).toBe("");
    });

    it("opens the plan's own invite tools when there is no crew link to hand out", async () => {
      crew.token = null;
      writePalNightAnswer(window.localStorage, "loud", LONDON_LATE);
      tonightsPlan("guest");
      await render();
      await act(async () => { await Promise.resolve(); });
      expect(whoButton()).toBeUndefined();
      expect(new URL(whoLink()!.href).pathname).toBe(`/plan/${PLAN_ID}`);
      expect(new URL(whoLink()!.href).hash).toBe("#share");
    });

    it("stops offering last night's plan on a page left open past its window", async () => {
      writePalNightAnswer(window.localStorage, "big", LONDON_LATE);
      tonightsPlan();
      await render();
      expect(whoButton()).toBeDefined();
      // To the next London noon: the plan's window closed at 05:30 and the question opens again.
      await act(async () => { vi.advanceTimersByTime(13 * 60 * 60_000); });
      await act(async () => { await Promise.resolve(); });
      expect(host.textContent).toContain(PAL_NIGHT_QUESTION);
      const bigOne = [...host.querySelectorAll<HTMLAnchorElement>("a.palChoice")][1]!;
      bigOne.addEventListener("click", (event) => event.preventDefault());
      await act(async () => bigOne.click());
      expect(whoButton()).toBeUndefined();
      expect(whoLink()).toBeUndefined();
      const open = [...host.querySelectorAll<HTMLAnchorElement>("a")].find((link) => link.textContent === "Open the plan")!;
      expect(new URL(open.href).pathname).toBe("/plan");
    });
  });
});
