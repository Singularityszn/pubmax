// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { planInviteTokenEvent } from "@/lib/planInviteTokenClient";

const state = vi.hoisted(() => ({
  identityResolved: true,
  user: { id: "11111111-1111-4111-8111-111111111111" } as { id: string } | null,
  session: null as { access_token: string; user: { id: string } } | null,
  loading: false,
  getCurrentUserId: (): string | null => state.user?.id ?? null,
  getAccessToken: vi.fn(),
  push: vi.fn(),
}));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => state }));
vi.mock("@/lib/authClient", () => ({ getAccessToken: state.getAccessToken }));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: state.push }),
  useSearchParams: () => new URLSearchParams("shortlist=1&area=bank"),
}));

import PlanShortlistForm from "@/components/plan/PlanShortlistForm";
import ComparisonShortlist from "@/components/plan/ComparisonShortlist";
import PlanShortlistPrice from "@/components/plan/PlanShortlistPrice";
import PlanShortlistHost from "@/components/plan/PlanShortlistHost";
import { ConfirmedShortlist } from "@/components/plan/PlanShortlistCard";
import PassportMutualVote from "@/components/profile/PassportMutualVote";
import { publishAuthActionState } from "@/lib/authedFetch";
import { setProviderAuthState, setProviderIdentity } from "@/lib/authProviderRevision";
import { ACTIVE_PLAN_KEY, markActivePlan, readActivePlan } from "@/lib/activePlan";
import { clearPlanCapability, restorePlanCapability } from "@/lib/planSessionCapability";
import type { ShortlistOption, ShortlistView } from "@/lib/planShortlist";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const id = "22222222-2222-4222-8222-222222222222";
const endpoint = `/api/plans/${id}/shortlist`;
const oldToken = "a".repeat(32);
const newToken = "b".repeat(32);
const option: ShortlistOption = {
  venueId: "pub-a", venueName: "Pub A", lat: 51.5, lng: -0.1, listedPint: null, reasons: ["Quiet"],
};
const view: ShortlistView = {
  options: [option], counts: { "pub-a": 0 }, myVote: null, confirmed: null, expiresAt: "2099-01-08T00:00:00Z",
};
const host = () => ({ shortlist: view, token: oldToken, budgetLimitPence: null, expired: false });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json" },
});
const session = () => json({ active: true, role: "host", collaborationAuthorized: true });
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  state.identityResolved = true;
  state.user = { id: "11111111-1111-4111-8111-111111111111" };
  state.session = null;
  localStorage.removeItem(ACTIVE_PLAN_KEY);
  state.getAccessToken.mockReset().mockResolvedValue("account-token");
  state.push.mockReset();
  publishAuthActionState({ status: "signed-in", identityResolved: true });
  setProviderIdentity("supabase", state.user.id);
  clearPlanCapability(id);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  clearPlanCapability(id);
  localStorage.removeItem(ACTIVE_PLAN_KEY);
  setProviderAuthState("supabase", "unresolved");
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function mountHost() {
  await act(async () => { root.render(createElement(PlanShortlistHost, { planId: id })); });
}
async function click(text: string) {
  const button = [...container.querySelectorAll("button")].find((node) => node.textContent === text);
  if (!button) throw new Error(`Missing button: ${text}`);
  await act(async () => button.click());
}
async function confirmPub() {
  container.querySelector<HTMLSelectElement>("select[name=venueId]")!.value = "pub-a";
  container.querySelector<HTMLInputElement>("input[name=start]")!.value = "2099-01-01T19:00";
  await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
}

it("only enables a same-name pub when its own address checks out", async () => {
  const venues = [
    { venueId: "venue-east", venueName: "The Bell" },
    { venueId: "venue-west", venueName: "  THE BELL " },
    { venueId: "venue-swan", venueName: "The Swan" },
  ];
  const east = deferred<Response>();
  const detail = { id: "venue-east", name: "The Bell", address: "East Street" };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url) =>
    url === "/api/venue/venue-east" ? east.promise : json({ venue: detail }));
  await act(async () => root.render(<PassportMutualVote venues={venues}>Pub links</PassportMutualVote>));
  await click("Choose together");
  const disabled = () => [...container.querySelectorAll("input")].map((input) => input.disabled);
  expect(disabled()).toEqual([true, true, false]);
  await act(async () => east.resolve(json({ venue: detail })));
  expect(disabled()).toEqual([false, true, false]);
  expect(container.textContent).toContain("East Street");
  expect(container.textContent).toContain("Address unavailable");
});

it("keeps earlier picks when a distant same-name pub needs a second address check", async () => {
  vi.stubGlobal("IntersectionObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  const venues = Array.from({ length: 40 }, (_, i) => ({
    venueId: `venue-${i}`, venueName: i < 38 ? `Pub ${i}` : "The Bell",
  }));
  const reply = deferred<Response>();
  const fetcher = vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new TypeError("Offline")).mockReturnValue(reply.promise);
  await act(async () => root.render(<PassportMutualVote venues={venues}>Pub links</PassportMutualVote>));
  await click("Choose together");
  expect(fetcher).not.toHaveBeenCalled();

  const first = container.querySelector<HTMLInputElement>("li input")!;
  const last = container.querySelector<HTMLInputElement>("li:last-child input")!;
  await act(async () => first.click());
  await act(async () => last.focus());
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0]?.[0]).toBe("/api/venue/venue-39");
  await act(async () => container.querySelector<HTMLButtonElement>("li:last-child button")!.focus());
  await click("Try again");
  expect(document.activeElement).toBe(last);
  await act(async () => last.click());
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[1]?.[0]).toBe("/api/venue/venue-39");
  expect(last.checked).toBe(false);
  expect(container.textContent).toContain("1 selected");

  await act(async () => reply.resolve(json({ venue: { id: "venue-39", name: "The Bell", address: "West Street" } })));
  expect(document.activeElement).toBe(last);
  expect(last.labels?.[0]?.textContent).toContain("West Street");
  await act(async () => last.click());
  expect(first.checked).toBe(true);
  expect(last.checked).toBe(true);
  expect(container.textContent).toContain("2 selected");
});

describe("organiser account continuity", () => {
  it("does not open a created vote after the account changes", async () => {
    const pending = deferred<Response>();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => String(input).startsWith("/api/plans/shortlist?")
      ? json({ options: [option, { ...option, venueId: "pub-b", venueName: "Pub B" }] }) : pending.promise);
    await act(async () => root.render(<ComparisonShortlist comparison="pub-a,pub-b" />));
    await act(async () => { await vi.waitFor(() => expect(container.textContent).toContain("Pub B")); });
    await click("Create vote");
    setProviderIdentity("supabase", "another-account");
    await act(async () => pending.resolve(json({ planId: id, created: true })));
    expect(state.push).not.toHaveBeenCalled();
  });
  it.each([true, false])("creates with the current account bearer when signed in: %s", async (signedIn) => {
    if (!signedIn) state.getAccessToken.mockResolvedValue(null);
    const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (String(input).startsWith("/api/plans/shortlist?")) return json({ options: [option] });
      const auth = new Headers(init?.headers).get("authorization");
      return auth === (signedIn ? "Bearer account-token" : null)
        ? json({ planId: id, created: true }) : json({ error: "Wrong account" }, 403);
    });
    await act(async () => { root.render(<PlanShortlistForm areas={[{ city: "London", options: [{ slug: "bank", name: "Bank" }] }]} initialArea="bank" anchor={null} matchDay={false} />); });
    await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await act(async () => container.querySelector<HTMLInputElement>("input[type=checkbox]")!.click());
    await click("Create shortlist");
    expect(state.push).toHaveBeenCalledWith(`/plan/${id}`);
    expect(fetcher.mock.calls.filter(([input]) => input === "/api/plans")).toHaveLength(1);
  });

  it.each(["account recovery", "anonymous cookie"])("loads and confirms through %s", async (mode) => {
    let cookie = mode === "anonymous cookie";
    setProviderAuthState("supabase", cookie ? "signed-out" : "authenticated");
    if (cookie) {
      state.user = null;
      state.getAccessToken.mockResolvedValue(null);
      publishAuthActionState({ status: "signed-out", identityResolved: true });
      setProviderIdentity("supabase", null);
    }
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (String(input).endsWith("/session")) {
        if (init?.method === "PATCH") {
          cookie = new Headers(init.headers).get("authorization") === "Bearer account-token";
          return cookie ? session() : json({ active: false }, 403);
        }
        return cookie ? session() : json({ active: false });
      }
      if (!cookie) return json({ error: "No organiser capability" }, 403);
      if (init?.method === "POST" && mode === "account recovery" &&
          new Headers(init.headers).get("authorization") !== "Bearer account-token") {
        return json({ code: "PLAN_SIGN_IN_REQUIRED" }, 401);
      }
      return init?.method === "POST"
        ? json({ shortlist: { ...view, confirmed: { venueId: "pub-a", startTime: "2099-01-01T19:00:00Z" } } })
        : json(host());
    });
    await mountHost();
    await confirmPub();
    expect(container.querySelector("time")?.dateTime).toBe("2099-01-01T19:00:00Z");
    expect(container.querySelector("a[href*='maps']")).not.toBeNull();
  });
});

describe("shortlist Plan activation", () => {
  it("claims an unconfirmed shortlist without replacing the live Plan, then activates the confirmed time", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2099-01-01T18:00:00Z"));
    const liveId = "33333333-3333-4333-8333-333333333333";
    markActivePlan(liveId, "2099-01-01T18:00:00Z", Date.now(), state.user!.id);
    state.session = { access_token: "account-token", user: state.user! };
    let claimed = false;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (String(input).endsWith("/session")) {
        if (init?.method === "PUT") {
          claimed = new Headers(init.headers).get("authorization") === "Bearer account-token";
          return json({ claimed });
        }
        return session();
      }
      return init?.method === "POST"
        ? json({ shortlist: { ...view, confirmed: { venueId: "pub-a", startTime: "2099-01-01T19:00:00Z" } } })
        : json(host());
    });
    await mountHost();
    expect(claimed).toBe(true);
    expect(readActivePlan()?.id).toBe(liveId);
    await confirmPub();
    expect(readActivePlan()).toMatchObject({ id, startTime: "2099-01-01T19:00:00Z", role: "host" });
  });
});

describe("rejected organiser capabilities", () => {
  it.each(["load", "refresh", "confirm", "rotate"].flatMap((action) =>
    [401, 403].map((status) => ({ action, status })),
  ))("recovers before the next request after $action returns $status", async ({ action, status }) => {
    let cookie = true;
    let recoveries = 0;
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (String(input).endsWith("/session")) {
        if (init?.method === "PATCH") {
          cookie = new Headers(init.headers).get("authorization") === "Bearer account-token";
          if (cookie) recoveries++;
        }
        return cookie ? session() : json({ active: false });
      }
      if (!cookie) return json({ error: "No organiser capability" }, status);
      if (String(input).endsWith("/invite-rotate")) return json({ inviteToken: newToken });
      return init?.method === "POST"
        ? json({ shortlist: { ...view, confirmed: { venueId: "pub-a", startTime: "2099-01-01T19:00:00Z" } } })
        : json(host());
    });
    if (action === "load") {
      await restorePlanCapability(id);
      cookie = false;
      await mountHost();
      await click("Try again");
    } else {
      await mountHost();
      cookie = false;
      const perform = () => action === "confirm" ? confirmPub()
        : click(action === "rotate" ? "Make new invite link" : "Refresh votes");
      await perform();
      expect(container.querySelector("input[type=url]")).toBeNull();
      expect(container.querySelector("form")).toBeNull();
      await click("Try again");
      if (action !== "refresh") await perform();
    }
    expect(recoveries).toBe(1);
    if (action === "confirm") expect(container.querySelector("time")?.dateTime).toBe("2099-01-01T19:00:00Z");
    else if (action === "rotate") expect(container.querySelector<HTMLInputElement>("input[type=url]")?.value).toContain(newToken);
    else expect(container.querySelector("form")).not.toBeNull();
    expect(container.textContent).not.toContain("No organiser capability");
  });
});

describe("superseded organiser reads", () => {
  it("withdraws a replaced link while the current vote is reloaded", async () => {
    const next = deferred<Response>();
    let reads = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/session")) return session();
      if (String(input) === endpoint && ++reads > 1) return next.promise;
      return json(host());
    });
    await mountHost();
    const field = () => container.querySelector<HTMLInputElement>("input[type=url]");
    expect(field()?.value).toContain(oldToken);
    await act(async () => {
      window.dispatchEvent(new StorageEvent("storage", {
        storageArea: localStorage, key: planInviteTokenEvent(id), newValue: "rotated",
      }));
    });
    expect(field()).toBeNull();
    expect(container.querySelector("a[href*='wa.me']")).toBeNull();
    await act(async () => next.resolve(json({ ...host(), token: newToken })));
    expect(field()?.value).toContain(newToken);
  });

  it.each([
    { action: "confirm", status: 200 }, { action: "rotate", status: 200 },
    { action: "confirm", status: 503 }, { action: "rotate", status: 503 },
  ])("keeps $action when an older refresh answers $status", async ({ action, status }) => {
    const stale = deferred<Response>();
    let reads = 0;
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (String(input).endsWith("/session")) return session();
      if (String(input).endsWith("/invite-rotate")) return json({ inviteToken: newToken });
      if (init?.method === "POST") return json({ shortlist: { ...view, confirmed: { venueId: "pub-a", startTime: "2099-01-01T19:00:00Z" } } });
      if (String(input) === endpoint && ++reads > 1) return stale.promise;
      return json(host());
    });
    await mountHost();
    await click("Refresh votes");
    if (action === "rotate") await click("Make new invite link");
    else await confirmPub();
    await act(async () => stale.resolve(json(status === 200 ? host() : { error: "Read failed" }, status)));
    if (action === "rotate") {
      expect(container.querySelector<HTMLInputElement>("input[type=url]")?.value).toContain(newToken);
      expect(container.textContent).toContain("New invite link ready");
    } else {
      expect(container.querySelector("time")?.dateTime).toBe("2099-01-01T19:00:00Z");
      expect(container.querySelector("form")).toBeNull();
      expect(container.textContent).toContain("Pub and time confirmed");
    }
  });
});

describe("shortlisted drink prices", () => {
  async function chooseHalf(options: ShortlistOption[], prices: (number | null)[], preview = false) {
    const shortlist = { ...view, options };
    const drink = { key: "fixture", category: "beer", drinkLabel: "Fixture Moon Ale", serving: "half" };
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const path = String(input);
      if (path.startsWith("/api/plans/shortlist?")) return json({ options });
      if (path.endsWith("/session")) return session();
      if (path.startsWith("/api/pub-comparison?")) return json({ drinks: [drink], coverage: "ready" });
      if (path === "/api/pub-comparison") return json({ venues: options.map(({ venueId, venueName }, index) => ({
        id: venueId, name: venueName, items: [{ status: prices[index] === null ? "missing" : "matched", evidence: {
          ...drink, pricePence: prices[index], publisher: "Fixture menu", sourceUrl: "https://menu.example.test/list",
          date: new Date().toISOString().slice(0, 10),
        } }],
      })) });
      return init?.method === "POST"
        ? json({ shortlist: { ...shortlist, confirmed: { venueId: "pub-a", startTime: "2099-01-01T19:00:00Z" } } })
        : json({ ...host(), shortlist });
    });
    if (preview) {
      await act(async () => root.render(<ComparisonShortlist comparison={options.map((pub) => pub.venueId).join(",")} />));
    } else await mountHost();
    const disclosure = container.querySelector("details")!;
    await act(async () => {
      disclosure.open = true;
      disclosure.dispatchEvent(new Event("toggle"));
    });
    const picker = disclosure.querySelector("select")!;
    await act(async () => { picker.value = drink.key; picker.dispatchEvent(new Event("change", { bubbles: true })); });
    return disclosure;
  }

  it.each(["preview", "saved"])("keeps Irish prices, totals and savings in euros in a %s vote", async (mode) => {
    const options = [
      { ...option, venueId: "venue-ie-n1" },
      { ...option, venueId: "venue-ie-n2", venueName: "Fixture B" },
    ];
    const disclosure = await chooseHalf(options, [345, 456], mode === "preview");
    const quantity = disclosure.querySelector<HTMLSelectElement>(".shortlistComparison__round select")!;
    await act(async () => { quantity.value = "3"; quantity.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(container.textContent).toContain("€10.35 vs €13.68");
    expect(container.textContent).toContain("€3.33 less");
    expect(container.textContent).toContain("€3.45");
    expect(container.textContent).toContain("€4.56");
  });

  it("keeps an unknown pub out of the lowest price before and after confirmation", async () => {
    const options = [option, { ...option, venueId: "pub-b", venueName: "Fixture B" }, { ...option, venueId: "pub-c", venueName: "Fixture C" }];
    const disclosure = await chooseHalf(options, [345, null, 456]);
    function checkPrices() {
      const rows = [...disclosure.querySelectorAll("tbody tr")];
      expect(rows.map((row) => row.querySelector("td strong")?.textContent ?? null)).toEqual(["£3.45", null, "£4.56"]);
      expect(rows[1]?.querySelector("td")?.textContent).toBe("Unknown");
      expect(rows.filter((row) => row.querySelector("td small")).map((row) => row.querySelector("th")?.textContent))
        .toEqual([expect.stringContaining(option.venueName)]);
    }
    checkPrices();
    await confirmPub();
    expect(container.contains(disclosure)).toBe(true);
    checkPrices();
  });
});

it("shows both the agreed Plan time and the changed fixture time", async () => {
  const fixture = { key: "a".repeat(64), title: "Example v Sample", kickoff: "2099-01-01T18:00:00Z", source: { label: "Fixture source", url: "https://example.invalid" } };
  const changed: ShortlistView = {
    ...view, options: [{ ...option, screening: { fixture, confirmedAt: "2099-01-01T10:00:00Z" } }],
    confirmed: { venueId: "pub-a", startTime: fixture.kickoff }, screeningChanged: true,
    screeningScheduleChange: { kickoff: "2099-01-01T20:00:00Z" },
  };
  await act(async () => root.render(createElement(ConfirmedShortlist, { view: changed })));
  expect([...container.querySelectorAll("time")].map((time) => time.dateTime)).toEqual([
    "2099-01-01T18:00:00Z", "2099-01-01T20:00:00Z",
  ]);
  expect(container.querySelector("[role=status] time")?.getAttribute("datetime")).toBe("2099-01-01T20:00:00Z");
  expect(container.querySelector("a[href*='maps']")).not.toBeNull();
});

it.each([
  [1, "pub-a", "£4.70"],
  [60, "pub-a", "£4.70"],
  [1, "venue-ie-n1", "€4.70"],
] as const)(
  "shows a %s-day report at %s in local currency without its date or reporter", async (age, venueId, amount) => {
    const now = Date.parse("2026-10-20T12:00:00Z");
    vi.spyOn(Date, "now").mockReturnValue(now);
    const createdAt = new Date(now - age * 86_400_000).toISOString();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ drops: [{
      id: "price-report", venueId, drink: "Guinness", priceGbp: 4.7, measure: "pint",
      status: "visible", provenance: "contributor", visibility: "public", createdAt, handle: "Evidence reporter",
    }] }));
    await act(async () => root.render(createElement(PlanShortlistPrice, { option: { ...option, venueId } })));
    const badge = container.querySelector(".priceBadge");
    expect(badge?.textContent).toContain(amount);
    expect(badge?.textContent?.includes("may have changed")).toBe(false);
    expect(container.textContent).not.toMatch(/Evidence reporter|2026-10/);
    expect(container.querySelector('a[href*="log=1"]')).not.toBeNull();
  },
);
