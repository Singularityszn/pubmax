// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authState = vi.hoisted(() => ({
  current: { user: null, loading: false, configured: false } as {
    user: { id: string } | null;
    loading: boolean;
    configured: boolean;
    providerAuthState?: "signed-out";
  },
  getCurrentUserId: (): string | null => authState.current.user?.id ?? null,
}));
const transport = vi.hoisted(() => ({ request: vi.fn<typeof fetch>() }));

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({ ...authState.current, getCurrentUserId: authState.getCurrentUserId }),
}));
vi.mock("@/components/auth/SignInButton", () => ({ default: () => null }));
// The meeting screen hands a chip or a typed ask to /pal/chat through the router.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }) }));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/lib/authedFetch", async (original) => ({
  ...(await original<typeof import("@/lib/authedFetch")>()),
  authedActionFetch: transport.request,
}));

import PalExperience from "@/components/pal/PalExperience";
import {
  DEFAULT_PAL_DRAFT,
  type PubPal,
} from "@/lib/pubPal";

let container: HTMLDivElement;
let root: Root | null = null;

async function settle(): Promise<void> {
  for (let turn = 0; turn < 8; turn += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

function buttonContaining(text: string): HTMLButtonElement {
  const button = [...container.querySelectorAll<HTMLButtonElement>("button")]
    .find((candidate) => candidate.textContent?.includes(text));
  if (!button) throw new Error(`Button not found: ${text}`);
  return button;
}

beforeEach(async () => {
  authState.current = { user: null, loading: false, configured: false };
  transport.request.mockReset();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.clear();
  window.sessionStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(createElement(PalExperience));
  });
  await settle();
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = null;
  container.remove();
  authState.current = { user: null, loading: false, configured: false };
  vi.restoreAllMocks();
});

describe("Pub Pal first meeting and onboarding", () => {
  // The meeting screen paints before the viewer's session answers, so Meet can
  // be tapped while auth is still loading. The owner settle that follows used
  // to reset the mode to the meeting and silently drop that tap.
  it("keeps a Meet tap made before the session answers", async () => {
    await act(async () => {
      root?.unmount();
    });
    authState.current = { user: null, loading: true, configured: true };
    root = createRoot(container);
    await act(async () => {
      root?.render(createElement(PalExperience));
    });
    await settle();

    await act(async () => {
      buttonContaining("Meet your Pub Pal").click();
    });
    expect(buttonContaining("Meet your Pub Pal").disabled).toBe(true);
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Opening your Pub Pal…");
    authState.current = { user: null, loading: false, configured: true };
    await act(async () => {
      root?.render(createElement(PalExperience));
    });
    await settle();

    expect(container.textContent).toContain("Choose your Pub Pal");
    expect(container.textContent).toContain("1 of 4");
  });
});

describe("Pub Pal setup for a signed-in account", () => {
  const ownerId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const timestamp = "2026-10-04T12:00:00.000Z";
  const pal: PubPal = {
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    ownerId,
    name: "Moss",
    appearance: DEFAULT_PAL_DRAFT.appearance,
    personality: DEFAULT_PAL_DRAFT.personality,
    voice: DEFAULT_PAL_DRAFT.voice,
    muted: false,
    hidden: false,
    proposalPreferences: { memories: false, routes: true },
    masteryPoints: 0,
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  beforeEach(() => {
    // jsdom does not implement scrollTo; creating a Pal asks for the top.
    vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
  });

  async function renderSignedIn(): Promise<void> {
    await act(async () => root?.unmount());
    authState.current = { user: { id: ownerId }, loading: false, configured: true };
    transport.request.mockImplementation(async (input, init) => {
      if (input === "/api/pub-pal" && init?.method === "POST") return Response.json({ pal }, { status: 201 });
      if (input === "/api/pub-pal") return Response.json({ pal: null });
      if (input === "/api/pub-pal/memories") return Response.json({ memories: [] });
      throw new Error(`Unexpected Pal request: ${String(input)}`);
    });
    root = createRoot(container);
    await act(async () => root?.render(createElement(PalExperience)));
    await settle();
    await act(async () => buttonContaining("Meet your Pub Pal").click());
    await settle();
  }

  // The meeting screen is a form screen: the chat box's own send is its one primary (#3363).

  it("creates the Pal without an age confirmation", async () => {
    await renderSignedIn();
    await act(async () => {
      const name = container.querySelector<HTMLInputElement>("input[placeholder='Any name you like']")!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Moss");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    for (let step = 0; step < 3; step += 1) {
      await act(async () => buttonContaining("Continue").click());
      await settle();
    }
    await act(async () => buttonContaining("Create my Pal").click());
    await settle();

    const create = transport.request.mock.calls.find(([, init]) => init?.method === "POST");
    const body = JSON.parse(String(create?.[1]?.body));
    expect(body).toMatchObject({ name: "Moss" });
    expect(body).not.toHaveProperty("adultConfirmed");
  });
});

describe("Pub Pal control saving", () => {
  it("rolls a failed mute back and tells the reader the setting did not save", async () => {
    await act(async () => root?.unmount());
    const ownerId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const timestamp = "2026-10-04T12:00:00.000Z";
    const pal: PubPal = {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      ownerId,
      name: "Moss",
      appearance: DEFAULT_PAL_DRAFT.appearance,
      personality: DEFAULT_PAL_DRAFT.personality,
      voice: DEFAULT_PAL_DRAFT.voice,
      muted: false,
      hidden: false,
      proposalPreferences: { memories: false, routes: true },
      masteryPoints: 0,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    authState.current = { user: { id: ownerId }, loading: false, configured: true };
    transport.request.mockImplementation(async (input, init) => {
      if (input === "/api/pub-pal" && init?.method === "PATCH") return Response.json({}, { status: 500 });
      if (input === "/api/pub-pal") return Response.json({ pal });
      if (input === "/api/pub-pal/memories") return Response.json({ memories: [] });
      throw new Error(`Unexpected Pal request: ${String(input)}`);
    });
    root = createRoot(container);
    await act(async () => root?.render(createElement(PalExperience)));
    await settle();

    await act(async () => {
      buttonContaining("Tap to mute everywhere").click();
    });
    await settle();

    expect(container.querySelector('[role="alert"]')?.textContent).toBe("We couldn't save that Pal setting.");
    expect(buttonContaining("Voice allowed").getAttribute("aria-pressed")).toBe("false");
  });
});

describe("Pub Pal shown to the crew", () => {
  it("is private until the person turns it on, and saves only that choice", async () => {
    await act(async () => root?.unmount());
    const ownerId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const timestamp = "2026-10-04T12:00:00.000Z";
    let pal: PubPal = {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      ownerId,
      name: "Moss",
      appearance: DEFAULT_PAL_DRAFT.appearance,
      personality: DEFAULT_PAL_DRAFT.personality,
      voice: DEFAULT_PAL_DRAFT.voice,
      muted: false,
      hidden: false,
      proposalPreferences: { memories: false, routes: true },
      masteryPoints: 0,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const patches: unknown[] = [];
    authState.current = { user: { id: ownerId }, loading: false, configured: true };
    transport.request.mockImplementation(async (input, init) => {
      if (input === "/api/pub-pal" && init?.method === "PATCH") {
        const patch = JSON.parse(String(init.body)) as Partial<PubPal>;
        patches.push(patch);
        pal = { ...pal, ...patch };
        return Response.json({ pal });
      }
      if (input === "/api/pub-pal") return Response.json({ pal });
      if (input === "/api/pub-pal/memories") return Response.json({ memories: [] });
      throw new Error(`Unexpected Pal request: ${String(input)}`);
    });
    root = createRoot(container);
    await act(async () => root?.render(createElement(PalExperience)));
    await settle();

    expect(buttonContaining("Private to you").getAttribute("aria-pressed")).toBe("false");
    await act(async () => buttonContaining("Tap to let your crew see it walk on a plan's map").click());
    await settle();
    expect(patches).toEqual([{ crewVisible: true }]);
    expect(buttonContaining("Shown to your crew").getAttribute("aria-pressed")).toBe("true");

    await act(async () => buttonContaining("Shown to your crew").click());
    await settle();
    expect(patches).toEqual([{ crewVisible: true }, { crewVisible: false }]);
    expect(buttonContaining("Private to you").getAttribute("aria-pressed")).toBe("false");
  });
});

describe("Pub Pal when the browser refuses storage", () => {
  // A full or blocked localStorage costs the cached copy of the Pal, never the
  // Pal itself or a working toggle: a write that throws must not drop the
  // server's Pal on load, and must not leave the control lock held.
  it("still loads the server's Pal and keeps every toggle working", async () => {
    await act(async () => root?.unmount());
    const ownerId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const timestamp = "2026-10-04T12:00:00.000Z";
    let pal: PubPal = {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      ownerId,
      name: "Moss",
      appearance: DEFAULT_PAL_DRAFT.appearance,
      personality: DEFAULT_PAL_DRAFT.personality,
      voice: DEFAULT_PAL_DRAFT.voice,
      muted: false,
      hidden: false,
      proposalPreferences: { memories: false, routes: true },
      masteryPoints: 0,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError");
    });
    authState.current = { user: { id: ownerId }, loading: false, configured: true };
    let patches = 0;
    transport.request.mockImplementation(async (input, init) => {
      if (input === "/api/pub-pal" && init?.method === "PATCH") {
        patches += 1;
        pal = { ...pal, ...(JSON.parse(String(init.body)) as Partial<PubPal>) };
        return Response.json({ pal });
      }
      if (input === "/api/pub-pal") return Response.json({ pal });
      if (input === "/api/pub-pal/memories") return Response.json({ memories: [] });
      throw new Error(`Unexpected Pal request: ${String(input)}`);
    });
    root = createRoot(container);
    await act(async () => root?.render(createElement(PalExperience)));
    await settle();

    expect(container.querySelector("#pal-home-title")?.textContent).toBe("Moss");

    await act(async () => buttonContaining("Tap to mute everywhere").click());
    await settle();
    expect(buttonContaining("Muted").getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector('[role="alert"]')).toBeNull();

    await act(async () => buttonContaining("Tap to allow voice").click());
    await settle();
    expect(patches).toBe(2);
    expect(buttonContaining("Voice allowed").getAttribute("aria-pressed")).toBe("false");

    // A Pal saved before the taste key existed reads as on.
    expect(buttonContaining("Taste read on").getAttribute("aria-pressed")).toBe("true");
    await act(async () => buttonContaining("Taste read on").click());
    await settle();
    expect(patches).toBe(3);
    expect(pal.proposalPreferences).toEqual({ memories: false, routes: true, taste: false });
    expect(buttonContaining("Taste read off").getAttribute("aria-pressed")).toBe("false");
    expect(buttonContaining("Pal won't read your favourite drink, diary, drops or saves")).toBeTruthy();
  });
});
