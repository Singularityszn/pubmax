/** @vitest-environment jsdom */

import { act, createElement } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { PLAN_STREAM_PENDING_ID, useDeferredFirstChange } from "@/components/plan/useDeferredFirstChange";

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
import { PLAN_DRAFT_KEY, writePlanDraftEnvelope } from "@/lib/planDraft";
import { readPlanIntakeDraft } from "@/lib/planIntake";
import { ASK_PLAN_DRAFT_STORAGE_KEY } from "@/lib/ask/types";
import { setProviderAuthState, setProviderIdentity } from "@/lib/authProviderRevision";
import { bindDeviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { choosePlanStops, planStopCount } from "./helpers/planComposerHarness";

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

it("replaces a signed-in account immediately even while the Plan stream is pending", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const marker = document.createElement("span");
  marker.id = PLAN_STREAM_PENDING_ID;
  host = document.createElement("div");
  document.body.append(marker, host);
  onTestFinished(() => marker.remove());
  const mounted = createRoot(host);
  root = mounted;
  function Account({ user }: { user: string }) {
    return useDeferredFirstChange({ user }, "/plan").user;
  }
  await act(async () => mounted.render(createElement(Account, { user: "first" })));
  await act(async () => mounted.render(createElement(Account, { user: "second" })));
  expect(host.textContent).toBe("second");
});

describe("the describe-first field on the form PlanComposer replaces", () => {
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

  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });

  describe("the painted people editor", () => {
    function paintForm() {
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
      vi.stubGlobal("fetch", vi.fn<typeof fetch>(async () => new Response("{}", { status: 503 })));
      window.localStorage.clear();
      window.sessionStorage.clear();
      host = document.createElement("main");
      host.innerHTML = renderToString(createElement(PlanComposer));
      document.body.append(host);
      // The parser runs the editor's script before it reaches the rows below it.
      const body = host.querySelector(".planNight__body")!;
      const [parent, next] = [body.parentNode!, body.nextSibling];
      body.remove();
      runScript(host.querySelector<HTMLScriptElement>(".planNight__early + script")!);
      parent.insertBefore(body, next);
      runScript(host.querySelector<HTMLScriptElement>(".planNight__rows + script")!);
      onTestFinished(() => { vi.restoreAllMocks(); });
    }
    const tap = (label: string) => {
      const target = [...host!.querySelectorAll<HTMLButtonElement>("button")]
        .find((candidate) => (candidate.getAttribute("aria-label") ?? candidate.textContent) === label && !candidate.closest("[hidden]"))!;
      target.focus();
      target.click();
    };
    const peopleRow = () => host!.querySelector<HTMLElement>('[data-night-row="people"]')!;
    const hydrate = () => act(async () => { root = hydrateRoot(host!, createElement(PlanComposer)); });

    it.each([false, true])("hands an open count to the planner, signed in: %s", async (signed) => {
      signedIn.current = signed;
      paintForm();
      peopleRow().click();
      const early = host!.querySelector<HTMLElement>(".planNight__early")!;
      expect(early.hidden).toBe(false);
      tap("One more");
      tap("One more");
      tap("One fewer");
      expect(early.querySelector("output")!.textContent).toBe("3");
      await hydrate();
      expect(host!.querySelector(".planNight__early")).toBeNull();
      expect(host!.querySelector(".planNight h1")?.textContent).toBe("How many people");
      expect(host!.querySelector(".planNight__stepper output")?.textContent).toBe("3");
      expect(document.activeElement?.getAttribute("aria-label")).toBe("One fewer");
    });

    it("keeps a count saved with Done, then the planner's editor starts from it", async () => {
      paintForm();
      peopleRow().click();
      tap("One more");
      tap("Done");
      expect(host!.querySelector<HTMLElement>(".planNight__early")!.hidden).toBe(true);
      expect(peopleRow().textContent).toBe("3 people");
      expect(document.activeElement).toBe(peopleRow());
      await hydrate();
      expect(peopleRow().textContent).toBe("3 people");
      expect(host!.querySelector(".planNight h1")?.textContent).not.toBe("How many people");
      // The saved night keeps it, so going back to the page restores it.
      await vi.waitFor(async () => {
        await act(async () => {});
        expect(readPlanIntakeDraft()?.answers.groupSize).toBe(3);
      });
      await act(async () => peopleRow().click());
      expect(host!.querySelector(".planNight__stepper output")?.textContent).toBe("3");
    });

    it("drops a count left with Back or Escape", async () => {
      paintForm();
      peopleRow().click();
      tap("One more");
      tap("Back");
      peopleRow().click();
      expect(host!.querySelector(".planNight__early output")!.textContent).toBe("2");
      tap("One more");
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      expect(host!.querySelector<HTMLElement>(".planNight__early")!.hidden).toBe(true);
      expect(peopleRow().textContent).toBe("How many people");
      await hydrate();
      expect(peopleRow().textContent).toBe("How many people");
      expect(host!.querySelector(".planNight h1")?.textContent).not.toBe("How many people");
    });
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
    await choosePlanStops(5);
    await reload();

    expect(field().value).toBe("Quiet pints in Clapham");
    expect(planStopCount()).toBe(5);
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
  const question = () => host!.querySelector('[aria-label="Choose a plan"]');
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
    expect([...host!.querySelectorAll('[role="status"]')].map((status) => status.textContent)).toContain("Which plan do you want?");
    expect(generated()).toHaveLength(0);
    await act(async () => button("Keep your plan").click());
    expect(document.activeElement).toBe(host!.querySelector("h1"));
    expect(planTitle().value).toBe("Birthday for Sam");
    expect(window.sessionStorage.getItem(PLAN_DRAFT_KEY)).toContain("The Soho Arms");
    expect(generated()).toHaveLength(0);
  });
});
