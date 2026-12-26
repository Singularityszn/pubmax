// @vitest-environment jsdom

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PLAN_HOST_NAME_KEY } from "@/lib/deviceAccountIdentity";

// What the describe prefill owes is a VALUE IN A FIELD, not a line order, so
// this file mounts the composer and reads the input. The rule it pins has three
// halves that a source read cannot see: the URL beats a held ask draft, the
// draft is SPENT either way (it is one-shot, and a URL visit used to leave it
// behind for the next /plan to open on somebody's earlier ask), and the URL
// prefill survives a `sessionStorage` that THROWS - which it does outright when
// site data is blocked or the document is a sandboxed frame.

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) =>
    createElement("a", { href }, children),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/plan",
  useRouter: () => ({
    back: () => undefined,
    forward: () => undefined,
    refresh: () => undefined,
    push: () => undefined,
    replace: () => undefined,
    prefetch: () => Promise.resolve(),
  }),
}));

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({ user: null, session: null, loading: false, identityResolved: true }),
}));

// Siblings of the field under test, each with its own coverage. The describe
// surface itself stays real: it is what adopts the prefill.
vi.mock("@/components/plan/PlanIntake", () => ({ default: () => null }));
vi.mock("@/components/plan/PlanCultureOpener", () => ({ default: () => null }));
vi.mock("@/components/wanted/WantedPlanChips", () => ({ default: () => null }));

vi.mock("@/lib/analytics", () => ({
  trackEvent: () => undefined,
  trackMeaningfulCoreAction: () => undefined,
  laneSourceFromSearch: () => null,
}));

import PlanComposer from "@/components/plan/PlanComposer";
import { openPlanSuggestions } from "./helpers/planComposerHarness";
import { ASK_PLAN_DRAFT_STORAGE_KEY } from "@/lib/ask/types";
import {
  createPlanIntakeDraft,
  reopenPlanIntakeStep,
  skipRemainingPlanIntake,
  writePlanIntakeDraft,
} from "@/lib/planIntake";
import { writePlanDraftEnvelope } from "@/lib/planDraft";
import * as planOccasion from "@/lib/planOccasion";
import { inferNightContext } from "@/lib/nightPlanning";

const URL_ASK = "Plan a crawl in Soho for 4";
const DRAFT_ASK = "an older ask nobody asked for again";

let root: Root | null = null;
let host: HTMLElement | null = null;

const realSessionStorage = Object.getOwnPropertyDescriptor(window, "sessionStorage")!;

const realLocalStorage = Object.getOwnPropertyDescriptor(window, "localStorage")!;

/**
 * Site data blocked, the way a browser really does it: `window.sessionStorage`
 * and `window.localStorage` are PROPERTY GETTERS, and a blocked browser raises
 * on the read itself rather than on a later method call. So the fake replaces
 * the getter, which is strictly stronger - naming the identifier anywhere is
 * enough to throw. `vi.spyOn` cannot express even the weaker form: jsdom's
 * Storage is a proxy, the spy silently never installs, and the assertion is
 * then vacuous.
 */
function blockStorage(): void {
  const refuse = (): never => {
    throw new DOMException("site data is blocked", "SecurityError");
  };
  Object.defineProperty(window, "sessionStorage", { configurable: true, get: refuse });
  Object.defineProperty(window, "localStorage", { configurable: true, get: refuse });
}

function restoreStorage(): void {
  Object.defineProperty(window, "sessionStorage", realSessionStorage);
  Object.defineProperty(window, "localStorage", realLocalStorage);
}

function setSearch(search: string): void {
  window.history.replaceState({}, "", `/plan${search}`);
}

const realLocation = Object.getOwnPropertyDescriptor(window, "location")!;

/**
 * A client-side navigation commits its address AFTER React has begun the
 * render for the route it lands on, so a render-phase read still answers the
 * route the drinker came from. This double is exactly that ordering: the FIRST
 * `location.search` read answers the previous route, every read after it the
 * new one. `/pal/chat`'s Open in Plan is that navigation, so the ask it hands
 * over is the one this file's whole rule is about.
 */
let stagedLocationReadPass = 0;
let stagedSearchForPass: string | null = null;

function stageClientNavigation(previousSearch: string, nextSearch: string): void {
  setSearch(nextSearch);
  stagedLocationReadPass = 0;
  stagedSearchForPass = null;
  const describeReal = planOccasion.parsePlanDescribeFromSearch;
  const handoffReal = planOccasion.parsePlanHandoffQueryFromSearch;
  vi.spyOn(planOccasion, "parsePlanDescribeFromSearch").mockImplementation(() => {
    stagedLocationReadPass += 1;
    const search = stagedLocationReadPass === 1 ? previousSearch : nextSearch;
    stagedSearchForPass = search;
    return describeReal(search);
  });
  vi.spyOn(planOccasion, "parsePlanHandoffQueryFromSearch").mockImplementation(() => {
    const search = stagedSearchForPass ?? nextSearch;
    return handoffReal(search);
  });
}

function restoreLocation(): void {
  Object.defineProperty(window, "location", realLocation);
}

function typeInto(selector: string, value: string): void {
  const field = document.querySelector<HTMLInputElement>(selector);
  if (!field) throw new Error(`${selector} did not render`);
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

function clickButton(label: string): void {
  const button = Array.from(document.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  if (!button) throw new Error(`no button reading ${label}`);
  button.click();
}

const HELD_ACCEPTANCE = {
  venueId: "venue-held",
  source: "pal" as const,
  cityId: "london" as const,
  acceptedArea: null,
  startsAt: null,
};

async function mountComposer(): Promise<void> {
  host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = createRoot(host!);
    root.render(createElement(PlanComposer));
  });
  await settleComposerEffects();
  await openPlanSuggestions(host);
}

/** Prefill and Pal auto-generate both schedule microtasks off effects. */
async function settleComposerEffects(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

/**
 * A route on the page puts every setting behind "Tune details": open it before
 * reading one. The sheet is a lazy chunk, so wait for its field to mount.
 */
async function openTuneDetails(): Promise<void> {
  if (document.querySelector("#plan-concierge-query")) return;
  const tune = Array.from(document.querySelectorAll("button")).find((button) =>
    button.textContent?.includes("Tune details"),
  );
  if (!tune) return;
  await act(async () => { tune.click(); });
  await vi.waitFor(() => {
    if (!document.querySelector("#plan-concierge-query")) throw new Error("Tune details has not mounted");
  }, { timeout: 4000 });
}

/** A Pub Pal `?query=` handoff may prefill describe-first or land in concierge after auto-generate. */
async function landedUrlAskValue(): Promise<string> {
  const describe = document.querySelector<HTMLInputElement>("#plan-describe-first-query");
  if (describe) return describe.value;
  await openTuneDetails();
  const concierge = document.querySelector<HTMLInputElement>("#plan-concierge-query");
  if (concierge) return concierge.value;
  throw new Error("URL ask did not land in describe-first or concierge field");
}

async function conciergeFieldValue(): Promise<string> {
  await openTuneDetails();
  const field = document.querySelector<HTMLInputElement>("#plan-concierge-query");
  if (!field) throw new Error("concierge field did not render");
  return field.value;
}

const DEFAULT_GENERATE_BODY = {
  grounded: true,
  groundingProof: "test-proof",
  stops: [
    { venueId: "venue-a", venueName: "Pub A" },
    { venueId: "venue-b", venueName: "Pub B" },
    { venueId: "venue-c", venueName: "Pub C" },
  ],
  inferredContext: { nightArea: "clapham", daypart: "evening", groupSize: 4 },
};

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo) => {
    const url = typeof input === "string" ? input : input.url;
    if (url.includes("/api/plans/generate")) {
      return new Response(JSON.stringify(DEFAULT_GENERATE_BODY), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify([]), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }));
  sessionStorage.clear();
  localStorage.clear();
  setSearch("");
});

afterEach(async () => {
  if (root) {
    const current = root;
    await act(async () => { current.unmount(); });
  }
  root = null;
  host?.remove();
  host = null;
  restoreLocation();
  restoreStorage();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.clear();
});

describe("PlanComposer describe prefill", () => {
  it("can clear Guinness and then ask for Camden Hells in Soho", async () => {
    const query = "Guinness crawl in Soho";
    const inferredContext = { ...inferNightContext(query).context, drinkCategory: "beer", beerId: "guinness" };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo) => {
      const url = typeof input === "string" ? input : input.url;
      return Response.json(url.includes("/api/plans/generate") ? { ...DEFAULT_GENERATE_BODY, inferredContext } : []);
    }));
    await mountComposer();
    await act(async () => {
      typeInto("#plan-describe-first-query", query);
      clickButton("Plan it");
      await Promise.resolve();
    });
    await settleComposerEffects();
    await openTuneDetails();
    const drinks = document.querySelector<HTMLSelectElement>("#plan-context-zero-proof")!;
    expect(drinks.selectedOptions[0]?.textContent).toBe("Guinness");
    await act(async () => {
      drinks.value = "any";
      drinks.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(drinks.value).toBe("any");
    await act(async () => typeInto("#plan-concierge-query", "Camden Hells in Soho, under £6 a pint"));
    await act(async () => { clickButton("Plan it again"); await Promise.resolve(); });
    const calls = vi.mocked(fetch).mock.calls.filter(([input]) => String(input).includes("/api/plans/generate"));
    const asked = JSON.parse(String((calls.at(-1)?.[1] as RequestInit).body)) as {
      query: string; context: { beerId?: string | null; nightArea?: string };
    };
    expect(asked.query).toContain("Camden Hells");
    expect(asked.context.beerId).toBeUndefined();
    expect(asked.context.nightArea).toBe("piccadilly-soho");
  });

  it.each([
    ["cheap wine in Soho for 2", "wine"],
    ["Lemonade without alcohol in Soho", "soft-drink"],
    ["Lager and wine in Soho", "other"],
  ])("keeps the drink in %s editable through route refresh", async (query, category) => {
    const inferredContext = inferNightContext(query).context;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo) => {
      const url = typeof input === "string" ? input : input.url;
      return new Response(JSON.stringify(url.includes("/api/plans/generate")
        ? { ...DEFAULT_GENERATE_BODY, inferredContext }
        : []), { status: 200, headers: { "content-type": "application/json" } });
    }));
    await mountComposer();

    await act(async () => {
      typeInto("#plan-describe-first-query", query);
      clickButton("Plan it");
      await Promise.resolve();
    });
    // The route arriving closes the sheet it was asked from: let it land first.
    await settleComposerEffects();

    await openTuneDetails();
    const drinks = document.querySelector<HTMLSelectElement>("#plan-context-zero-proof");
    expect(drinks?.value).toBe(category);
    expect(document.querySelector('label[for="plan-time"]')?.textContent).toBe("First stop");
    expect(Array.from(drinks?.options ?? []).map((option) => option.value)).toEqual(
      expect.arrayContaining(["beer", "wine", "cocktail", "whisky", "gin", "vodka", "rum", "shot", "coffee", "soft-drink"]),
    );

    await act(async () => {
      drinks!.value = "cocktail";
      drinks!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(drinks?.value).toBe("cocktail");
    expect(document.querySelector('label[for="plan-time"]')?.textContent).toBe("First stop");
    expect(document.querySelector("#plan-route-status")?.textContent).toContain("Route needs refreshing");

    await openTuneDetails();
    await act(async () => {
      clickButton("Plan it again");
      await Promise.resolve();
    });
    const generateCalls = vi.mocked(fetch).mock.calls.filter(([input]) =>
      (typeof input === "string" ? input : input instanceof Request ? input.url : String(input))
        .includes("/api/plans/generate"));
    const refreshed = JSON.parse(String((generateCalls.at(-1)?.[1] as RequestInit).body)) as {
      context: { drinkCategory?: string | null; zeroProof?: boolean };
    };
    expect(refreshed.context).toMatchObject({ drinkCategory: "cocktail", zeroProof: false });

    await settleComposerEffects();
    await openTuneDetails();
    const anyDrinks = document.querySelector<HTMLSelectElement>("#plan-context-zero-proof");
    await act(async () => {
      anyDrinks!.value = "any";
      anyDrinks!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(anyDrinks?.value).toBe("any");
    await act(async () => {
      clickButton("Plan it again");
      await Promise.resolve();
    });
    const clearedCalls = vi.mocked(fetch).mock.calls.filter(([input]) =>
      (typeof input === "string" ? input : input instanceof Request ? input.url : String(input))
        .includes("/api/plans/generate"));
    const cleared = JSON.parse(String((clearedCalls.at(-1)?.[1] as RequestInit).body)) as {
      context: { drinkCategory?: string | null; zeroProof?: boolean };
    };
    expect(cleared.context).toMatchObject({ drinkCategory: null, zeroProof: false });
    expect(document.querySelector('label[for="plan-time"]')?.textContent).toBe("First pint");

    await settleComposerEffects();
    await openTuneDetails();
    const zeroDrinks = document.querySelector<HTMLSelectElement>("#plan-context-zero-proof");
    await act(async () => {
      zeroDrinks!.value = "zero-proof";
      zeroDrinks!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(zeroDrinks?.value).toBe("zero-proof");
    await act(async () => {
      clickButton("Plan it again");
      await Promise.resolve();
    });
    const zeroProofCalls = vi.mocked(fetch).mock.calls.filter(([input]) =>
      (typeof input === "string" ? input : input instanceof Request ? input.url : String(input))
        .includes("/api/plans/generate"));
    const zeroProof = JSON.parse(String((zeroProofCalls.at(-1)?.[1] as RequestInit).body)) as {
      context: { drinkCategory?: string | null; zeroProof?: boolean };
    };
    expect(zeroProof.context).toMatchObject({ drinkCategory: null, zeroProof: true });
    expect(document.querySelector('label[for="plan-time"]')?.textContent).toBe("First stop");
  });

  it("prefers the URL ask over a held draft, and spends the draft anyway", async () => {
    sessionStorage.setItem(
      ASK_PLAN_DRAFT_STORAGE_KEY,
      JSON.stringify({ query: DRAFT_ASK }),
    );
    setSearch(`?query=${encodeURIComponent(URL_ASK)}`);

    await mountComposer();

    expect(await landedUrlAskValue()).toBe(URL_ASK);
    // One-shot: the next /plan visit must not reopen on this ask.
    expect(sessionStorage.getItem(ASK_PLAN_DRAFT_STORAGE_KEY)).toBeNull();
  });

  it("still lands the URL ask when the browser refuses site data", async () => {
    setSearch(`?query=${encodeURIComponent(URL_ASK)}`);
    blockStorage();

    await mountComposer();

    // The composer has to survive whole, not just the prefill effect: a persist
    // effect that names a blocked storage throws during the same flush and
    // React unmounts the tree, which reads as a blank /plan. This mounts the
    // composer alone - the page's own AuthProvider is mocked out here.
    expect(await landedUrlAskValue()).toBe(URL_ASK);
  });

  it("does not generate when describe-first asks for an unsupported night patch", async () => {
    await mountComposer();

    await act(async () => {
      typeInto("#plan-describe-first-query", "Hackney crawl tonight");
      clickButton("Plan it");
      await Promise.resolve();
      await Promise.resolve();
    });

    const generateCalls = vi.mocked(fetch).mock.calls.filter(([input]) => {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      return url.includes("/api/plans/generate");
    });
    expect(generateCalls).toHaveLength(0);
  });
});

// A URL ask is a fresher intention than anything the browser held, and the two
// states below are the ones that used to hide the only surface showing it - so
// the CTA landed on /plan with the ask nowhere on screen and nothing said.
describe("PlanComposer never drops a URL ask", () => {
  it("keeps the full describe-first ask in the composer while typing", async () => {
    writePlanDraftEnvelope(
      {
        title: "Friday plan",
        creatorName: "Karan",
        startTime: "2026-08-28T18:00:00.000Z",
        conciergeQuery: "",
        stops: [
          { key: 1, venueId: "venue-a", venueName: "Pub A" },
          { key: 2, venueId: "venue-b", venueName: "Pub B" },
          { key: 3, venueId: "venue-c", venueName: "Pub C" },
        ],
      },
      "manual",
      sessionStorage,
    );

    await mountComposer();
    await act(async () => {
      typeInto("#plan-describe-first-query", "Camden crawl");
    });

    expect(await conciergeFieldValue()).toBe("Camden crawl");
  });

  it("uses submitted concierge text as area authority for the main composer button", async () => {
    writePlanIntakeDraft(skipRemainingPlanIntake(createPlanIntakeDraft({ kind: "patch", id: "clapham" })));
    writePlanDraftEnvelope(
      {
        title: "Friday plan",
        creatorName: "Karan",
        startTime: "2026-08-28T18:00:00.000Z",
        conciergeQuery: "Camden crawl tonight",
        stops: [
          { key: 1, venueId: "venue-a", venueName: "Pub A" },
          { key: 2, venueId: "venue-b", venueName: "Pub B" },
          { key: 3, venueId: "venue-c", venueName: "Pub C" },
        ],
      },
      "manual",
      sessionStorage,
    );

    await mountComposer();

    await openTuneDetails();
    const concierge = document.querySelector<HTMLInputElement>("#plan-concierge-query");
    if (!concierge) throw new Error("concierge query did not render");
    const button = concierge.parentElement?.querySelector<HTMLButtonElement>("button");
    if (!button) throw new Error("concierge submit did not render");

    await act(async () => {
      button.click();
      await Promise.resolve();
    });

    const generateCalls = vi.mocked(fetch).mock.calls.filter(([input]) => {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      return url.includes("/api/plans/generate");
    });
    expect(generateCalls).toHaveLength(1);
    const body = JSON.parse(String((generateCalls[0]?.[1] as RequestInit).body)) as {
      intake?: { area?: { id?: string } | null };
    };
    expect(body.intake?.area?.id).toBe("camden");
  });

  function progressedWizard() {
    return reopenPlanIntakeStep(skipRemainingPlanIntake(createPlanIntakeDraft({ kind: "patch", id: "soho" })), "accessibility");
  }

  it("opens describe-first over an unfinished wizard draft", async () => {
    writePlanIntakeDraft(progressedWizard());
    setSearch(`?query=${encodeURIComponent(URL_ASK)}`);

    await mountComposer();

    expect(await landedUrlAskValue()).toBe(URL_ASK);
  });

  it("lands the ask in the composer's own field when a held pub opens it", async () => {
    // A held acceptance opens the full composer, so describe-first never renders.
    writePlanDraftEnvelope(
      {
        title: "",
        creatorName: "",
        startTime: "",
        conciergeQuery: "",
        stops: [{ key: 1, venueId: "venue-held", venueName: "The Held Arms" }],
        acceptedAnchor: {
          venueId: "venue-held",
          source: "pal",
          cityId: "london",
          acceptedArea: null,
          startsAt: null,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        },
      },
      "planning-intent",
      sessionStorage,
    );
    setSearch(`?query=${encodeURIComponent(URL_ASK)}`);

    await mountComposer();

    expect(document.querySelector("#plan-describe-first-query")).toBeNull();
    expect(await conciergeFieldValue()).toBe(URL_ASK);
  });

  it("beats a held draft on a client navigation, where the mount render saw the old route", async () => {
    sessionStorage.setItem(
      ASK_PLAN_DRAFT_STORAGE_KEY,
      JSON.stringify({ query: DRAFT_ASK }),
    );
    stageClientNavigation("", `?query=${encodeURIComponent(URL_ASK)}`);

    await mountComposer();
    await settleComposerEffects();

    // Pal `?query=` auto-generates, so describe-first is replaced by the
    // route. The URL ask still beat the draft: generate spent that line,
    // never the held session ask.
    const fetchMock = vi.mocked(fetch);
    const generateCall = fetchMock.mock.calls.find(([input]) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      return url.includes("/api/plans/generate");
    });
    expect(generateCall).toBeTruthy();
    const generateInit = generateCall?.[1] as RequestInit | undefined;
    expect(String(generateInit?.body ?? "")).toContain(URL_ASK);
    expect(String(generateInit?.body ?? "")).not.toContain(DRAFT_ASK);
    expect(sessionStorage.getItem(ASK_PLAN_DRAFT_STORAGE_KEY)).toBeNull();
  });

  it("does not come back over a concierge line typed after the held pub is released", async () => {
    // A completed wizard draft keeps the full composer open after the release,
    // so the surface holding the ask never changes - only what the drinker has
    // typed into it since.
    writePlanIntakeDraft(skipRemainingPlanIntake(createPlanIntakeDraft()));
    writePlanDraftEnvelope(
      {
        title: "",
        creatorName: "",
        startTime: "",
        conciergeQuery: "",
        stops: [{ key: 1, venueId: "venue-held", venueName: "The Held Arms" }],
        acceptedAnchor: {
          ...HELD_ACCEPTANCE,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        },
      },
      "planning-intent",
      sessionStorage,
    );
    setSearch(`?query=${encodeURIComponent(URL_ASK)}`);

    await mountComposer();
    expect(await conciergeFieldValue()).toBe(URL_ASK);

    const typed = "Something else entirely, in Peckham";
    await act(async () => { typeInto("#plan-concierge-query", typed); });
    await act(async () => { clickButton("Release this pub"); });

    expect(await conciergeFieldValue()).toBe(typed);
  });
});

describe("Pal handoff auto-generates once on /plan?query=", () => {
  it("POSTs generate on mount for a Pub Pal query handoff", async () => {
    setSearch(`?query=${encodeURIComponent(URL_ASK)}`);
    await mountComposer();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    const fetchMock = vi.mocked(fetch);
    const generateCall = fetchMock.mock.calls.find(([input]) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      return url.includes("/api/plans/generate");
    });
    expect(generateCall).toBeTruthy();
    expect(document.querySelector("#plan-route-status")?.textContent).toContain("Route ready");
    expect(document.body.textContent).not.toContain("Route refreshed");

    await openTuneDetails();
    await act(async () => { clickButton("Plan it again"); });
    await settleComposerEffects();
    expect(document.querySelector("#plan-route-status")?.textContent).toContain("Route refreshed");
  });
});

describe("The host name comes from the account", () => {
  async function generateRoute(): Promise<void> {
    setSearch(`?query=${encodeURIComponent(URL_ASK)}`);
    await mountComposer();
    await settleComposerEffects();
    expect(document.body.textContent).toContain("Route ready");
  }

  it("does not show a previous host name from the device", async () => {
    localStorage.setItem(PLAN_HOST_NAME_KEY, "Karan");
    await generateRoute();
    expect(document.body.textContent).not.toContain("Shown on the invite as Karan");
  });
});
