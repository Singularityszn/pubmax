/** @vitest-environment jsdom */

import { act, createElement } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

const signedIn = vi.hoisted(() => ({ current: false, accountId: "account-a", resolved: false, unavailable: false }));

vi.mock("@/components/auth/AuthProvider", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/components/auth/AuthProvider")>();
  return {
    ...original,
    useAuth: () => signedIn.current
      ? { ...original.useAuth(), identityResolved: true, user: { id: signedIn.accountId } }
      : { ...original.useAuth(), identityUnavailable: signedIn.unavailable, ...(signedIn.resolved ? { identityResolved: true, user: null } : {}) },
  };
});

vi.mock("@/lib/authedFetch", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/authedFetch")>();
  return {
    ...original,
    authedFetch: (...args: Parameters<typeof original.authedFetch>) => signedIn.current
      ? Promise.resolve(new Response(JSON.stringify({
        wanteds: [{ id: "wanted-a", status: "open", venueKind: "curated", venueName: "The Wanted Arms" }],
      }), { status: 200, headers: { "content-type": "application/json" } }))
      : original.authedFetch(...args),
  };
});

vi.mock("next/navigation", () => ({
  usePathname: () => "/plan",
  useRouter: () => ({
    prefetch: () => Promise.resolve(),
    push: () => undefined,
    replace: () => undefined,
  }),
  useSearchParams: () => new URLSearchParams(),
}));

import PlanComposer from "@/components/plan/PlanComposer";
import PlanDescribeFirst from "@/components/plan/PlanDescribeFirst";
import PlanStarterRoute from "@/components/plan/PlanStarterRoute";
import { PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY, writePlanDraftEnvelope } from "@/lib/planDraft";
import { PLAN_INTAKE_STORAGE_KEY, createPlanIntakeDraft, readPlanIntakeDraft, skipRemainingPlanIntake } from "@/lib/planIntake";
import { ASK_PLAN_DRAFT_STORAGE_KEY } from "@/lib/ask/types";
import { setProviderAuthState, setProviderIdentity } from "@/lib/authProviderRevision";
import { bindDeviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { writePlanningIntent } from "@/lib/planningIntent";
import { readOnboardingAlternative, switchOnboardingPlan } from "@/lib/planOnboardingRecoveryStorage";

// PlanComposer paints its form on the server and, when hydration finds a
// draft or an ask to recover, MOUNTS IT AGAIN so the state initialisers read
// them. On a throttled phone the script lands seconds after the paint, so the
// painted entry opens suggestions natively and its field takes the reader's
// words before hydration. The painted form offers no action until it is live.

let host: HTMLElement | null = null;
let root: Root | null = null;

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  host?.remove();
  host = null;
  signedIn.current = false;
  signedIn.accountId = "account-a";
  signedIn.resolved = false;
  signedIn.unavailable = false;
  setProviderIdentity("supabase", null);
  setProviderAuthState("supabase", "unresolved");
  vi.unstubAllGlobals();
});

function button(label: string): HTMLButtonElement {
  return [...host!.querySelectorAll<HTMLButtonElement>("button")].find(
    (candidate) => candidate.textContent === label,
  )!;
}

function field(): HTMLInputElement {
  return host!.querySelector<HTMLInputElement>("#plan-describe-first-query")!;
}

async function render(
  ready: boolean | undefined,
  onSubmit: (query: string) => void,
  onGuideMeInstead: () => void = () => undefined,
) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(createElement(PlanDescribeFirst, {
      onSubmit,
      onGuideMeInstead,
      initialQuery: "Quiet in Clapham for 4, not pricey",
      ...(ready === undefined ? {} : { ready }),
    }));
  });
  return { field: field(), sortIt: button("Plan it") };
}

function typeInto(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

// The reader's pre-hydration tap on Describe your night opens a popover natively.
// jsdom has no popover, so the test opens it the way the browser reports it.
function openEarlySuggestions() {
  const flag = host!.querySelector<HTMLElement>(`#${button("Describe your night").getAttribute("popovertarget")}`)!;
  const matches = flag.matches.bind(flag);
  let open = true;
  Object.assign(flag, {
    matches: (selector: string) => selector === ":popover-open" ? open : matches(selector),
    hidePopover: () => { open = false; },
  });
}

function runScript(script: HTMLScriptElement) {
  expect(script).not.toBeNull();
  const currentScript = vi.spyOn(document, "currentScript", "get").mockReturnValue(script);
  try {
    new Function("window", "document", script.textContent!)(window, document);
  } finally {
    currentScript.mockRestore();
  }
}

function runEarlyProbe() {
  runScript(host!.querySelector<HTMLScriptElement>("button[popovertarget] + script")!);
}

describe("the early Describe your night recovery probe", () => {
  afterEach(() => {
    window.history.replaceState(null, "", "/");
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.restoreAllMocks();
  });

  function paint() {
    host = document.createElement("div");
    host.innerHTML = renderToString(createElement(PlanComposer));
    document.body.append(host);
    runEarlyProbe();
  }

  it("keeps the early button available on a clean first visit", () => {
    window.history.replaceState(null, "", "/plan");
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.localStorage.setItem("theme", "night");
    paint();
    expect(button("Describe your night").getAttribute("popovertarget")).toBe("plan-early-suggest");
  });

  it.each([
    "pubmaxx:plan-draft:v1", "pubmax:plan-draft:v2",
    "pubmaxx:plan-route-draft:v1", "pubmax:plan-route-draft:v2",
    "pubmax:plan-intake:v1", "pubmax:plan-onboarding-alternative:v1",
    "pubmax:ask-plan-draft:v1", "pubmax:planning-intent:v1",
    "pubmax:onboarding:planner-handoff:v1", "PLAN-recovery",
  ])("blocks the early button for recovery key %s in either store", (key) => {
    window.history.replaceState(null, "", "/plan");
    for (const storage of [window.localStorage, window.sessionStorage]) {
      window.localStorage.clear();
      window.sessionStorage.clear();
      storage.setItem(key, "{}");
      paint();
      expect(button("Describe your night").hasAttribute("popovertarget")).toBe(false);
      host!.remove();
      host = null;
    }
  });

  it.each(["?describe=Clapham", "?query=Clapham", "?occasion=quiet", "?from=onboarding", "?unrelated=1"])(
    "blocks the early button for an address request %s", (search) => {
      window.localStorage.clear();
      window.sessionStorage.clear();
      window.history.replaceState(null, "", `/plan${search}`);
      paint();
      expect(button("Describe your night").hasAttribute("popovertarget")).toBe(false);
    },
  );

  // The approved recovery contract blocks native early input before hydration.
  it.each(["describe", "manual", "wizard", "completed"] as const)(
    "blocks early input when a saved %s draft exists before hydration", (mode) => {
      window.history.replaceState(null, "", "/plan");
      expect(writePlanDraftEnvelope({
        title: "Friday plan", creatorName: "Karan", startTime: "",
        conciergeQuery: "Quiet pints in Clapham", stops: [],
        ...(mode === "manual" || mode === "wizard" ? { entryMode: mode } : {}),
        ...(mode === "completed" ? { requestIntake: skipRemainingPlanIntake(createPlanIntakeDraft()) } : {}),
      }, "manual", window.sessionStorage).v2).toBe(true);
      paint();
      expect(button("Describe your night").hasAttribute("popovertarget")).toBe(false);
    },
  );

  it("blocks early input when a plan switch was interrupted before hydration", () => {
    window.history.replaceState(null, "", "/plan");
    writePlanDraftEnvelope({
      title: "Friday plan", creatorName: "Karan", startTime: "",
      conciergeQuery: "Quiet pints in Clapham", stops: [],
    }, "manual", window.sessionStorage);
    const blocked = {
      getItem: window.localStorage.getItem.bind(window.localStorage),
      setItem: () => { throw new Error("Interrupted switch"); },
      removeItem: () => { throw new Error("Interrupted switch"); },
    } as unknown as Storage;
    expect(switchOnboardingPlan(window.sessionStorage, blocked, signedIn.accountId)).toBe(false);
    expect(readOnboardingAlternative(window.sessionStorage, signedIn.accountId)?.phase).toBe("pending");
    paint();
    expect(button("Describe your night").hasAttribute("popovertarget")).toBe(false);
  });

  it("blocks early input when a held pub exists before hydration", () => {
    window.history.replaceState(null, "", "/plan");
    expect(writePlanningIntent({
      source: "near", cityId: "london", acceptedVenueId: "garden-shed",
      acceptedArea: { kind: "borough", name: "Merton" }, startsAt: null,
      displayEvidence: { kind: "directory", observedAt: null },
    })).not.toBeNull();
    paint();
    expect(button("Describe your night").hasAttribute("popovertarget")).toBe(false);
  });

  it("blocks early input when a stored map ask exists before hydration", () => {
    window.history.replaceState(null, "", "/plan");
    window.sessionStorage.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({
      query: "Quiet pints in Clapham", stopIds: [], stopNames: [],
      createdAt: new Date().toISOString(), origin: "map",
    }));
    paint();
    expect(button("Describe your night").hasAttribute("popovertarget")).toBe(false);
  });

  it.each(["?describe=Quiet+in+Clapham", "?query=Quiet+in+Clapham", "?occasion=quiet"])(
    "blocks early input when an address request %s exists before hydration", (search) => {
      window.history.replaceState(null, "", `/plan${search}`);
      paint();
      expect(button("Describe your night").hasAttribute("popovertarget")).toBe(false);
    },
  );

  it.each(["localStorage", "sessionStorage"] as const)("blocks the early button when %s cannot be read", (name) => {
    window.history.replaceState(null, "", "/plan");
    window.localStorage.clear();
    window.sessionStorage.clear();
    const inaccessible = vi.spyOn(window, name, "get").mockImplementation(() => {
      throw new DOMException("Storage unavailable", "SecurityError");
    });
    try {
      paint();
      expect(button("Describe your night").hasAttribute("popovertarget")).toBe(false);
    } finally {
      inaccessible.mockRestore();
    }
  });
});

describe("the describe-first field on the form PlanComposer replaces", () => {
  it("takes words but offers no action until the real form mounts", async () => {
    const onSubmit = vi.fn();
    const onGuideMeInstead = vi.fn();
    signedIn.current = true;
    const { field, sortIt } = await render(false, onSubmit, onGuideMeInstead);
    const wantedChip = button("The Wanted Arms");
    const exampleChip = host!.querySelector<HTMLButtonElement>(".planDescribeFirst__chip:not(.planDescribeFirst__chip--culture)")!;
    const cultureChip = host!.querySelector<HTMLButtonElement>(".planDescribeFirst__chip--culture")!;
    const stopCount = button("2");
    const guideMe = button("Step by step");

    expect(field.readOnly).toBe(false);
    expect(field.form).toBeNull();
    for (const action of [sortIt, exampleChip, cultureChip, wantedChip, stopCount, guideMe]) {
      expect(action.getAttribute("aria-disabled")).toBe("true");
      await act(async () => action.click());
    }
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onGuideMeInstead).not.toHaveBeenCalled();
    expect(button("2").getAttribute("aria-pressed")).toBe("false");
  });

  it("takes input and submits on the mounted form", async () => {
    const onSubmit = vi.fn();
    const { field, sortIt } = await render(undefined, onSubmit);

    expect(field.readOnly).toBe(false);
    expect(sortIt.hasAttribute("aria-disabled")).toBe(false);
    await act(async () => sortIt.click());
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]![0]).toBe("Quiet in Clapham for 4, not pricey");
  });

  it.each([
    { query: "Clapham tonight", requested: 1 },
    { query: "One pub in Clapham tonight", requested: 3 },
  ])("preserves the explicit $requested stop choice with query $query", async ({ query, requested }) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(createElement(PlanDescribeFirst, {
        onSubmit: vi.fn(), onGuideMeInstead: vi.fn(), initialQuery: query,
        initialStopCount: requested as 1 | 3,
        initialStopCountSource: "picker",
      }));
    });
    expect(button(String(requested)).getAttribute("aria-pressed")).toBe("true");
  });

  it.each([1, 3, 6] as const)("uses a changed controlled count of %s across submit, guide and chip actions", async (requested) => {
    const onSubmit = vi.fn();
    const onGuideMeInstead = vi.fn();
    const onStopCountChange = vi.fn();
    await render(true, onSubmit, onGuideMeInstead);
    const paint = async (initialStopCount: 1 | 2 | 3 | 6) => {
      await act(async () => {
        root!.render(createElement(PlanDescribeFirst, {
          initialQuery: "One pub in Clapham tonight", initialStopCount,
          initialStopCountSource: "picker",
          onSubmit, onGuideMeInstead, onStopCountChange,
        }));
      });
    };
    await paint(2);
    await paint(requested);
    expect(button(String(requested)).getAttribute("aria-pressed")).toBe("true");
    await act(async () => typeInto(field(), "One pub in Clapham tonight"));
    await act(async () => button("Plan it").click());
    expect(onSubmit).toHaveBeenLastCalledWith("One pub in Clapham tonight", requested);
    await act(async () => button("Step by step").click());
    expect(onGuideMeInstead).toHaveBeenLastCalledWith(requested);
    await act(async () => typeInto(field(), ""));
    const chip = host!.querySelector<HTMLButtonElement>(".planDescribeFirst__chip:not(.planDescribeFirst__chip--culture)")!;
    await act(async () => chip.click());
    expect(onSubmit.mock.calls.at(-1)?.[1]).toBe(requested);
    expect(onStopCountChange).not.toHaveBeenCalled();
    await act(async () => button("4").click());
    expect(onStopCountChange).toHaveBeenLastCalledWith(4);
    expect(button(String(requested)).getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps an uncontrolled picker choice over later typed count words", async () => {
    const onSubmit = vi.fn();
    await render(true, onSubmit);
    await act(async () => button("4").click());
    await act(async () => typeInto(field(), "One pub in Clapham tonight"));
    expect(button("4").getAttribute("aria-pressed")).toBe("true");
    await act(async () => button("Plan it").click());
    expect(onSubmit).toHaveBeenLastCalledWith("One pub in Clapham tonight", 4);
  });

  it.each([
    { query: "Clapham tonight", requested: undefined },
    { query: "One pub in Clapham tonight", requested: 1 },
    { query: "Three pubs in Clapham tonight", requested: 3 },
  ])("transfers only requested intent for $query through submit and guide", async ({ query, requested }) => {
    const onSubmit = vi.fn();
    const onGuideMeInstead = vi.fn();
    await render(true, onSubmit, onGuideMeInstead);
    await act(async () => typeInto(field(), query));
    expect(button(String(requested ?? 3)).getAttribute("aria-pressed")).toBe("true");
    await act(async () => button("Plan it").click());
    expect(onSubmit).toHaveBeenLastCalledWith(query, requested);
    await act(async () => button("Step by step").click());
    expect(onGuideMeInstead).toHaveBeenLastCalledWith(requested);
  });

  it("enables suggestions after hydration and takes a query when opened", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ error: "offline" }), { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    host = document.createElement("div");
    host.innerHTML = renderToString(createElement(PlanComposer));
    document.body.append(host);

    expect(button("Describe your night").disabled).toBe(false);
    expect(host.querySelector("#plan-composer")).toBeNull();

    await act(async () => {
      root = hydrateRoot(host!, createElement(PlanComposer));
    });
    expect(button("Describe your night").hasAttribute("popovertarget")).toBe(false);

    await act(async () => button("Describe your night").click());
    expect(field().readOnly).toBe(false);
    expect(button("Plan it").hasAttribute("aria-disabled")).toBe(false);
    await act(async () => typeInto(field(), "Quiet in Clapham for 4"));
    await act(async () => button("Plan it").click());

    const generate = fetchMock.mock.calls.find(([url]) => String(url) === "/api/plans/generate");
    expect(generate).toBeDefined();
    expect(String(generate![1]?.body)).toContain("Quiet in Clapham for 4");
  });

  it("keeps suggestions opened and words typed before hydration", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    window.localStorage.clear();
    window.sessionStorage.clear();
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ error: "offline" }), { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    host = document.createElement("div");
    host.innerHTML = renderToString(createElement(PlanComposer));
    document.body.append(host);
    runEarlyProbe();
    openEarlySuggestions();
    const painted = field();
    typeInto(painted, "Quiet in Clapham for 4");

    await act(async () => {
      root = hydrateRoot(host!, createElement(PlanComposer));
    });

    expect(host.querySelector(".planNight")).toBeNull();
    expect(field()).toBe(painted);
    expect(field().value).toBe("Quiet in Clapham for 4");
    expect(field().form?.id).toBe("plan-composer");
    await act(async () => button("Plan it").click());
    const generate = fetchMock.mock.calls.find(([url]) => String(url) === "/api/plans/generate");
    expect(String(generate![1]?.body)).toContain("Quiet in Clapham for 4");
  });

  describe("a tap before hydration", () => {
    async function tapThenHydrate(between: () => void = () => undefined, told = false) {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      onTestFinished(() => { vi.useRealTimers(); });
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
      for (const storage of [window.localStorage, window.sessionStorage]) storage.clear();
      const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ error: "offline" }), { status: 503 }));
      vi.stubGlobal("fetch", fetchMock);
      host = document.createElement("div");
      host.innerHTML = renderToString(createElement(PlanComposer));
      document.body.append(host);
      runEarlyProbe();
      new Function(host.querySelector("#plan-early-failed + script")!.textContent!)();
      openEarlySuggestions();
      typeInto(field(), "Quiet in Clapham for 4");
      button("Plan it").click();
      button("Plan it").click();
      expect(button("Plan it").getAttribute("aria-busy")).toBe("true");
      expect(host.querySelector<HTMLElement>("#plan-early-busy")!.hidden).toBe(false);
      between();
      expect(host.querySelector<HTMLElement>("#plan-early-failed")!.hidden).toBe(!told);
      await act(async () => { root = hydrateRoot(host!, createElement(PlanComposer)); });
      // The live form takes the held tap on its own zero timer. Fire that timer here: a second one would race it.
      await act(async () => { vi.advanceTimersByTime(0); });
      expect(host.querySelector("[data-plan-early], #plan-early-failed")).toBeNull();
      if (told) expect(field().value).toBe("Quiet in Clapham for 4");
      return fetchMock.mock.calls.filter(([url]) => String(url) === "/api/plans/generate");
    }

    it("sends the plan once", async () => {
      const sent = await tapThenHydrate();
      expect(sent.map(([, init]) => String(init?.body))).toEqual([expect.stringContaining("Quiet in Clapham for 4")]);
    });

    it.each([
      ["the words change", () => typeInto(field(), "Quiet in Clapham for 5"), false],
      ["the page is left", () => { window.dispatchEvent(new Event("pagehide")); }, false],
      ["the account changes", () => window.localStorage.setItem("pubmax_account_owner", "account-b"), false],
      ["the phone goes offline", () => { window.dispatchEvent(new Event("offline")); }, true],
      ["the planner never arrives", () => { vi.advanceTimersByTime(10_000); }, true],
    ])("sends nothing when %s in between", async (_, between, told) => {
      expect(await tapThenHydrate(between, told)).toHaveLength(0);
    });
  });

  it("shows the priced starter after opening suggestions and plans its words on an empty field", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    // The case above left its request on this device; a first visit holds none.
    window.localStorage.clear();
    window.sessionStorage.clear();
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ error: "offline" }), { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const starter = {
      ask: "cheap pints tonight in Shoreditch",
      route: createElement(PlanStarterRoute, {
        starter: {
          ask: "cheap pints tonight in Shoreditch",
          heading: "Cheap pints in Shoreditch",
          summary: "1 stop · £3.50 a head",
          stops: [{
            venueId: "venue-a",
            venueName: "The Old George",
            estimatedPintPricePence: 350,
            priceKind: "listed" as const,
            pintPriceEvidence: {
              venueId: "venue-a",
              pence: 350,
              serving: "pint" as const,
              source: { label: "Pint Prices", url: "https://example.com/prices", observedAt: "2026-11-09" },
            },
          }],
        },
      }),
    };
    host = document.createElement("div");
    host.innerHTML = renderToString(createElement(PlanComposer, { starter }));
    document.body.append(host);

    expect(host.querySelector(".planNight")).not.toBeNull();

    await act(async () => {
      root = hydrateRoot(host!, createElement(PlanComposer, { starter }));
    });
    expect(errors.mock.calls.filter(([message]) => /hydrat/i.test(String(message)))).toEqual([]);
    errors.mockRestore();

    await act(async () => button("Describe your night").click());
    expect(host.querySelector(".planStarter")?.textContent).toContain("The Old George£3.50");
    await act(async () => button("Plan it").click());
    const generate = fetchMock.mock.calls.find(([url]) => String(url) === "/api/plans/generate");
    expect(JSON.parse(String(generate![1]?.body)).query).toBe(starter.ask);
  });
});

// A remount rebuilds every node of the composer, which a phone pays for twice:
// a second full render, and a fresh paint the browser scores as the page's
// largest. With nothing to recover the server's form is the form a remount
// would build, so it is kept and goes live where it stands.
describe("PlanComposer's hydration remount", () => {
  async function hydrateAt(search: string, clearStorage = true, typed = "", clientTime?: Date) {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async () => new Response("{}", { status: 503 })));
    window.history.replaceState(null, "", `/plan${search}`);
    // Drafts an earlier test left behind are exactly what a remount recovers.
    if (clearStorage) {
      window.localStorage.clear();
      window.sessionStorage.clear();
    }
    host = document.createElement("main");
    host.innerHTML = renderToString(createElement(PlanComposer));
    document.body.append(host);
    const painted = host.querySelector(".planNight");
    runEarlyProbe();
    if (typed) {
      openEarlySuggestions();
      typeInto(field(), typed);
    }
    if (clientTime) vi.setSystemTime(clientTime);
    await act(async () => {
      root = hydrateRoot(host!, createElement(PlanComposer));
    });
    return { painted, live: host.querySelector(".planNight, #plan-composer") };
  }

  async function reload() {
    await act(async () => root!.unmount());
    root = null;
    host!.remove();
    host = null;
    return hydrateAt(window.location.search, false);
  }

  function blockStorageWrites() {
    for (const name of ["localStorage", "sessionStorage"] as const) {
      const storage = window[name];
      storage.clear();
      vi.stubGlobal(name, {
        getItem: storage.getItem.bind(storage),
        setItem: () => { throw new DOMException("Storage is full", "QuotaExceededError"); },
        removeItem: storage.removeItem.bind(storage),
        clear: storage.clear.bind(storage),
        key: storage.key.bind(storage),
        get length() { return storage.length; },
      } satisfies Storage);
    }
  }

  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });

  it("opens the row pressed before hydration", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async () => new Response("{}", { status: 503 })));
    window.localStorage.clear();
    window.sessionStorage.clear();
    host = document.createElement("main");
    host.innerHTML = renderToString(createElement(PlanComposer));
    document.body.append(host);
    runScript(host.querySelector<HTMLScriptElement>(".planNight__rows + script")!);
    host.querySelector<HTMLElement>('[data-night-row="people"]')!.click();
    await act(async () => { root = hydrateRoot(host!, createElement(PlanComposer)); });
    expect(host.querySelector(".planNight h1")?.textContent).toBe("How many people");
  });

  it("keeps the server-painted form when there is nothing to recover", async () => {
    const { painted, live } = await hydrateAt("");

    expect(painted).not.toBeNull();
    expect(live).toBe(painted);
    expect(button("Describe your night").disabled).toBe(false);
  });

  it.each([false, true])("leaves an untouched first visit unsaved across hydration and reload with writes blocked: %s", async (blocked) => {
    if (blocked) blockStorageWrites();
    const initial = await hydrateAt("");
    expect(initial.live).toBe(initial.painted);

    for (let visit = 0; visit < 2; visit += 1) {
      expect(host!.querySelector("#plan-composer")).toBeNull();
      expect(button("Describe your night").disabled).toBe(false);
      expect(window.localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBeNull();
      expect(window.sessionStorage.getItem(PLAN_DRAFT_KEY)).toBeNull();
      expect(window.sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBeNull();
      expect(host!.textContent).not.toContain("could not be saved");
      expect(host!.textContent).not.toContain("Your description could not be saved");
      if (visit === 0) {
        const next = await reload();
        expect(next.live).toBe(next.painted);
      }
    }
  });

  it.each([false, true])("recognises a real stop-count edit after hydration with writes blocked: %s", async (blocked) => {
    if (blocked) blockStorageWrites();
    await hydrateAt("");
    await act(async () => button("Describe your night").click());
    await act(async () => button("5").click());

    expect(button("5").getAttribute("aria-pressed")).toBe("true");
    if (blocked) {
      expect(window.localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBeNull();
      expect(host!.textContent).toContain("Your changes could not be saved on this device. Keep this page open to keep them.");
    } else {
      expect(readPlanIntakeDraft()?.answers.stopCount).toBe(5);
      expect(host!.textContent).not.toContain("could not be saved");
      await reload();
      expect(readPlanIntakeDraft()?.answers.stopCount).toBe(5);
    }
  });

  it.each([null, "account-b"])("discards early words when account A departs for %s", async (nextAccount) => {
    signedIn.current = true;
    // The rounded Tonight choice changes between the server render and hydration.
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-16T00:45:59Z"));
      await hydrateAt("", true, "A private outing in Soho", new Date("2026-12-16T00:46:00Z"));
    } finally {
      vi.useRealTimers();
    }
    await act(async () => root!.render(createElement(PlanComposer)));
    expect(field().value).toBe("A private outing in Soho");

    signedIn.current = nextAccount !== null;
    signedIn.accountId = nextAccount ?? "account-a";
    await act(async () => root!.render(createElement(PlanComposer)));

    expect(host!.querySelector(".planNight")).not.toBeNull();
    await act(async () => button("Describe your night").click());
    expect(field().value).toBe("");
  });

  it("restores a saved description after the probe blocks early input", async () => {
    await hydrateAt("");
    await act(async () => button("Describe your night").click());
    await act(async () => typeInto(field(), "Quiet pints in Clapham"));
    await act(async () => button("5").click());
    await reload();

    expect(field().value).toBe("Quiet pints in Clapham");
    expect(button("5").getAttribute("aria-pressed")).toBe("true");
  });

  it("remounts and retains a URL handoff request when generation fails", async () => {
    const { painted, live } = await hydrateAt("?query=Quiet%20in%20Clapham%20for%204");

    expect(painted).not.toBeNull();
    expect(live).not.toBe(painted);
    expect(host!.querySelector<HTMLInputElement>("#plan-concierge-query")?.value).toBe("Quiet in Clapham for 4");
  });

  it("restores the stored map ask after the probe blocks early input", async () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.sessionStorage.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({
      query: "Quiet pints in Clapham", stopIds: [], stopNames: [],
      createdAt: new Date().toISOString(), origin: "map",
    }));
    await hydrateAt("", false);

    expect(field().value).toBe("Quiet pints in Clapham");
    expect(window.sessionStorage.getItem(ASK_PLAN_DRAFT_STORAGE_KEY)).toBeNull();
  });

  function savePalRequest(owner: string | null) {
    window.localStorage.clear();
    window.sessionStorage.clear();
    if (owner) bindDeviceAccountOwner(owner, window.localStorage, window.sessionStorage);
    window.sessionStorage.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({
      query: "Quiet in Clapham for 4", stopIds: ["venue-a", "venue-b", "venue-c"], stopNames: ["Pub A", "Pub B", "Pub C"],
      createdAt: new Date().toISOString(), origin: "pal",
    }));
  }
  const generated = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes("/api/plans/generate"));

  it("keeps the Pal's pubs when the account answers after Plan opens", async () => {
    savePalRequest(signedIn.accountId);
    await hydrateAt("?query=Quiet%20in%20Clapham%20for%204", false);
    expect(generated()).toHaveLength(0);

    signedIn.current = true;
    setProviderIdentity("supabase", signedIn.accountId);
    await act(async () => root!.render(createElement(PlanComposer)));
    await vi.waitFor(() => expect(generated()).not.toHaveLength(0));
    expect(JSON.parse(String(generated()[0]![1]?.body)).anchor).toMatchObject({
      source: "pal", venueId: "venue-a", venueIds: ["venue-a", "venue-b", "venue-c"],
    });
  });

  async function openWithFailedCheck(account: boolean, olderPlan: boolean) {
    savePalRequest(account ? signedIn.accountId : null);
    if (olderPlan) writePlanDraftEnvelope({
      title: "Friday in Soho", creatorName: "Karan", startTime: "", conciergeQuery: "Pints in Soho",
      stops: [{ key: 1, venueId: "venue-soho", venueName: "The Soho Arms" }],
    }, "manual", window.sessionStorage);
    signedIn.unavailable = true;
    setProviderAuthState("supabase", "unavailable");
    await hydrateAt("?query=Quiet%20in%20Clapham%20for%204", false);
    await act(async () => {});
  }

  // A retry asks again before it answers.
  async function recoverCheck(account: boolean) {
    signedIn.unavailable = false;
    setProviderAuthState("supabase", "unresolved");
    await act(async () => root!.render(createElement(PlanComposer)));
    signedIn.current = account;
    signedIn.resolved = !account;
    if (account) setProviderIdentity("supabase", signedIn.accountId);
    else setProviderAuthState("supabase", "signed-out");
    await act(async () => root!.render(createElement(PlanComposer)));
  }
  const question = () => host!.querySelector('[aria-label="Choose a planning request"]');
  const planTitle = () => host!.querySelector<HTMLInputElement>("#plan-title")!;

  it.each([["the owner", true], ["a guest", false]])("keeps an open Plan when a failed account check recovers for %s", async (_reader, account) => {
    await openWithFailedCheck(account, false);
    await vi.waitFor(() => expect(generated()).not.toHaveLength(0));
    expect(JSON.stringify(generated())).not.toContain("venue-a");
    const sent = generated().length;
    const typed = host!.querySelector<HTMLInputElement>("#plan-concierge-query")!;
    await act(async () => typeInto(typed, "Birthday for Sam"));

    await recoverCheck(account);
    expect(typed.isConnected).toBe(true);
    expect(typed.value).toBe("Birthday for Sam");
    expect(question()).toBeNull();
    expect(generated()).toHaveLength(sent);
  });

  it.each([["the owner", true], ["a guest", false]])("asks before a Pal request replaces the older plan of %s", async (_reader, account) => {
    await openWithFailedCheck(account, true);
    expect(generated()).toHaveLength(0);
    await vi.waitFor(() => expect(host!.textContent).toContain("The Soho Arms"));
    await act(async () => typeInto(planTitle(), "Birthday for Sam"));

    planTitle().focus();
    await recoverCheck(account);
    expect(question()?.textContent).toContain("The Soho Arms");
    expect(host!.querySelectorAll("h1")).toHaveLength(1);
    expect(document.activeElement).toBe(planTitle());
    expect([...host!.querySelectorAll('[role="status"]')].map((status) => status.textContent)).toContain("Which plan would you like to use?");
    expect(generated()).toHaveLength(0);
    await act(async () => button("Keep your existing plan").click());
    expect(document.activeElement).toBe(host!.querySelector("h1"));
    expect(planTitle().value).toBe("Birthday for Sam");
    expect(window.sessionStorage.getItem(PLAN_DRAFT_KEY)).toContain("The Soho Arms");
    expect(generated()).toHaveLength(0);
  });

  it.each([["the owner", true], ["a guest", false]])("starts the new route by hand for %s while the account check still fails", async (_reader, account) => {
    await openWithFailedCheck(account, true);
    await act(async () => button("Start the new request").click());
    expect(generated()).toHaveLength(0);
    expect(document.activeElement).toBe(button("Keep your existing plan"));

    await act(async () => button("Start the new request").click());
    await vi.waitFor(() => expect(generated()).not.toHaveLength(0));
    // A reload has only storage to say whose plans the switch moved. It also starts a new request log.
    await reload();
    expect(host!.textContent).toContain("Your previous plan is kept until you close this tab.");
    await recoverCheck(account);
    expect(question()).toBeNull();
    expect(generated()).toHaveLength(0);
    await act(async () => button("Restore previous plan").click());
    expect(host!.textContent).toContain("The Soho Arms");
  });
});
