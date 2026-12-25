// @vitest-environment jsdom

import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as getPosterCode } from "@/app/get/[code]/route";
import NearPageClient from "@/components/nearme/NearPageClient";
import PosterLandingAnalytics from "@/components/PosterLandingAnalytics";
import { setAnalyticsConsent } from "@/lib/analytics";
import { sanitizeEvent } from "@/lib/analyticsEvents";
import {
  mintPosterCode,
  parsePosterCodes,
  type PosterCode,
} from "@/lib/posterCodes";
import {
  isPosterLandingArrival,
  posterNearHref,
  POSTER_LANDING_SESSION_KEY,
  readPosterLandingMedium,
  readPosterLandingSession,
  rememberPosterLandingSession,
} from "@/lib/posterLanding";

const MINTED: PosterCode[] = vi.hoisted(() => [
  { code: "h4jyp", medium: "beermat", place: "red-lion-se1", campaign: "launch-2026-11" },
  { code: "kx7mp", medium: "poster", place: "the-crown" },
]);

vi.mock("@/lib/posterCodes.json", () => ({ default: MINTED }));

const navigation = vi.hoisted(() => ({ query: new URLSearchParams() }));

vi.mock("next/navigation", () => ({
  useSearchParams: () => navigation.query,
  usePathname: () => window.location.pathname,
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/components/nearme/NearMeNow", () => ({ default: () => null }));
vi.mock("@/components/nearme/NearDeskNow", () => ({ default: () => null }));
vi.mock("@/components/nearme/NearModeSwitch", () => ({ default: () => null }));
vi.mock("@/components/nearme/NearOnboardingChip", () => ({ default: () => null }));
vi.mock("@/components/nearme/NearPintRoulette", () => ({ default: () => null }));
vi.mock("@/lib/posthogClient", () => ({
  capturePosthogPageview: vi.fn(),
  syncPosthogConsent: vi.fn(),
  posthogSessionId: () => null,
}));

describe("poster landing redirect helpers", () => {
  it("builds /near with src=poster and preserved utm tags", () => {
    expect(posterNearHref({ src: "poster" })).toBe("/near?src=poster");
    expect(
      posterNearHref({
        src: "poster",
        utm_source: "bar-qr",
        utm_medium: "poster",
        junk: "drop-me",
      }),
    ).toBe("/near?src=poster&utm_source=bar-qr&utm_medium=poster");

    const params = new URLSearchParams(
      "src=poster&utm_campaign=soho&fbclid=tracked",
    );
    expect(posterNearHref(params)).toBe(
      "/near?src=poster&utm_campaign=soho",
    );
  });
});

describe("poster_landing analytics", () => {
  it("keeps a known medium and a minted code, and nothing else", () => {
    expect(sanitizeEvent("poster_landing")).toEqual({
      name: "poster_landing",
      props: {},
    });
    expect(
      sanitizeEvent("poster_landing", { medium: "beermat", code: "h4jyp" }),
    ).toEqual({ name: "poster_landing", props: { medium: "beermat", code: "h4jyp" } });
    expect(
      sanitizeEvent("poster_landing", {
        medium: "billboard",
        code: "not-minted",
        note: "free text",
        src: "poster",
      }),
    ).toEqual({ name: "poster_landing", props: {} });
    expect(sanitizeEvent("poster_landing", { code: "H4JYP" })).toEqual({
      name: "poster_landing",
      props: {},
    });
  });
});

describe("poster short links", () => {
  function get(code: string) {
    return getPosterCode(new Request(`https://pubmaxxing.com/get/${code}`), {
      params: Promise.resolve({ code }),
    });
  }

  it("sends a minted code to /near with its campaign tags", async () => {
    const response = await get("h4jyp");
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://pubmaxxing.com/near?src=poster&utm_source=red-lion-se1&utm_medium=beermat&utm_campaign=launch-2026-11&utm_content=h4jyp",
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toMatch(/noindex/);
  });

  it("lands an unknown code on /near without attribution", async () => {
    for (const code of ["nope1", "../admin", "a%20b"]) {
      expect((await get(code)).headers.get("location"), code).toBe(
        "https://pubmaxxing.com/near",
      );
    }
  });
});

describe("rendered poster arrivals", () => {
  let host: HTMLDivElement;
  let root: Root;
  let frames: Map<number, FrameRequestCallback>;
  let frameId: number;
  const send = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    localStorage.clear();
    sessionStorage.clear();
    navigation.query = new URLSearchParams();
    vi.stubGlobal("performance", { getEntriesByType: vi.fn(() => []) });
    frames = new Map();
    frameId = 0;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.set(++frameId, callback);
      return frameId;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
    vi.stubGlobal("navigator", { doNotTrack: "0" });
    send.mockReset();
    send.mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", send);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    setAnalyticsConsent(false);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function renderArrival(href: string) {
    window.history.replaceState(null, "", href);
    navigation.query = new URLSearchParams(window.location.search);
    await act(async () => root.render(createElement(Fragment, null,
      createElement(PosterLandingAnalytics), createElement(NearPageClient),
    )));
    await act(async () => {
      const pending = [...frames.values()];
      frames.clear();
      pending.forEach((callback) => callback(0));
    });
  }

  function deliveredEvents() {
    return send.mock.calls.map(([url, init]) => ({
      url,
      payload: JSON.parse(String(init?.body)) as Record<string, unknown>,
    }));
  }

  it.each([
    ["h4jyp", "beer mat", "beermat"],
    ["kx7mp", "pub poster", "poster"],
  ])("renders and records the minted %s arrival once", async (code, noun, medium) => {
    setAnalyticsConsent(true);
    const response = await getPosterCode(new Request(`https://pubmaxxing.com/get/${code}`), {
      params: Promise.resolve({ code }),
    });
    const destination = new URL(response.headers.get("location") ?? "");
    await renderArrival(destination.pathname + destination.search);

    expect(host.textContent).toContain(`You scanned a ${noun}.`);
    expect(sessionStorage.getItem(POSTER_LANDING_SESSION_KEY)).toBe(medium);
    expect(deliveredEvents()).toEqual([{
      url: "/api/events",
      payload: expect.objectContaining({
        name: "poster_landing",
        props: { medium, code },
        path: "/near",
        analyticsConsent: true,
      }),
    }]);

    await renderArrival("/near?patch=soho");
    expect(host.textContent).toContain(`You scanned a ${noun}.`);
    expect(sessionStorage.getItem(POSTER_LANDING_SESSION_KEY)).toBe(medium);
    expect(send).toHaveBeenCalledTimes(1);

    await act(async () => root.unmount());
    root = createRoot(host);
    await renderArrival("/near");
    expect(host.textContent).toBe("");
    expect(sessionStorage.getItem(POSTER_LANDING_SESSION_KEY)).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each(["denied", "do-not-track"])(
    "shows the arrival but sends no event for %s consent",
    async (decision) => {
      if (decision === "denied") setAnalyticsConsent(false);
      if (decision === "do-not-track") {
        setAnalyticsConsent(true);
        vi.stubGlobal("navigator", { doNotTrack: "1" });
      }
      await renderArrival("/near?src=poster&utm_content=h4jyp");
      expect(host.textContent).toContain("You scanned a beer mat.");
      expect(send).not.toHaveBeenCalled();
    },
  );
});

describe("poster code registry", () => {
  it("refuses a registry that would mislabel a scan", () => {
    expect(parsePosterCodes(MINTED)).toEqual(MINTED);
    expect(() => parsePosterCodes({})).toThrow(/array/);
    expect(() => parsePosterCodes([MINTED[0], MINTED[0]])).toThrow(/twice/);
    expect(() => parsePosterCodes([{ ...MINTED[0], medium: "flyer" }])).toThrow(/medium/);
    expect(() => parsePosterCodes([{ ...MINTED[0], code: "Red Lion" }])).toThrow(/code/);
    expect(() => parsePosterCodes([{ ...MINTED[0], place: "" }])).toThrow(/place/);
    expect(() => parsePosterCodes([{ ...MINTED[0], campaign: "x@y" }])).toThrow(/campaign/);
  });

  it("keeps a chosen code and campaign, and refuses bad input", () => {
    const random = () => "zzzzz";
    expect(
      mintPosterCode(
        MINTED,
        { place: "the-ship", medium: "poster", campaign: "launch-2026-11", code: "ship" },
        random,
      ),
    ).toEqual({ code: "ship", medium: "poster", place: "the-ship", campaign: "launch-2026-11" });
    expect(() => mintPosterCode(MINTED, { place: "the-ship", medium: "poster", code: "kx7mp" }, random)).toThrow(/already minted/);
    expect(() => mintPosterCode(MINTED, { place: "the-ship", medium: "flyer" }, random)).toThrow(/medium/);
    expect(() => mintPosterCode(MINTED, { place: "The Ship", medium: "poster" }, random)).toThrow(/place/);
    expect(() => mintPosterCode(MINTED, { place: "the-ship", medium: "poster" }, () => "h4jyp")).toThrow(/free code/);
  });
});

describe("poster landing session flag", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("remembers and reads a same-tab session flag", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    });

    expect(readPosterLandingSession()).toBe(false);
    expect(isPosterLandingArrival(null)).toBe(false);
    rememberPosterLandingSession();
    expect(store.get(POSTER_LANDING_SESSION_KEY)).toBe("poster");
    expect(readPosterLandingSession()).toBe(true);
    rememberPosterLandingSession("beermat");
    expect(readPosterLandingMedium()).toBe("beermat");
    store.set(POSTER_LANDING_SESSION_KEY, "1");
    expect(readPosterLandingMedium()).toBe("poster");
    store.set(POSTER_LANDING_SESSION_KEY, "junk");
    expect(readPosterLandingSession()).toBe(false);
    rememberPosterLandingSession();
    expect(isPosterLandingArrival(null)).toBe(true);
    expect(isPosterLandingArrival("poster")).toBe(true);
  });
});
