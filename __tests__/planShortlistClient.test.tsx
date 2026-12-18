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
import { ConfirmedShortlist, ShortlistOptionDetails } from "@/components/plan/PlanShortlistCard";
import { publishAuthActionState } from "@/lib/authedFetch";
import { setProviderIdentity } from "@/lib/authProviderRevision";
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
  vi.useRealTimers();
  vi.restoreAllMocks();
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

describe("organiser account continuity", () => {
  it("keeps the selected comparison pubs until the host chooses to publish", async () => {
    const second = { ...option, venueId: "pub-b", venueName: "Pub B" };
    let submitted: unknown;
    const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (String(input).startsWith("/api/plans/shortlist?")) return json({ options: [option, second] });
      submitted = JSON.parse(String(init?.body));
      return json({ planId: id, created: true });
    });
    await act(async () => root.render(<ComparisonShortlist comparison="pub-a,pub-b" />));
    await act(async () => { await vi.waitFor(() => expect(container.textContent).toContain("Pub B")); });
    expect(fetcher.mock.calls.filter(([input]) => input === "/api/plans")).toHaveLength(0);
    await click("Create vote");
    expect(submitted).toMatchObject({ shortlist: { comparisonVenueIds: ["pub-a", "pub-b"] } });
    expect(state.push).toHaveBeenCalledWith(`/plan/${id}`);
  });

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

  it("does not navigate after the host leaves during creation", async () => {
    const pending = deferred<Response>();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => String(input).startsWith("/api/plans/shortlist?")
      ? json({ options: [option, { ...option, venueId: "pub-b", venueName: "Pub B" }] }) : pending.promise);
    await act(async () => root.render(<ComparisonShortlist comparison="pub-a,pub-b" />));
    await act(async () => { await vi.waitFor(() => expect(container.textContent).toContain("Pub B")); });
    await click("Create vote");
    await act(async () => root.render(null));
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

  it("activates a reopened shortlist with its confirmed time", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/session")) return session();
      return json({ ...host(), shortlist: { ...view, confirmed: { venueId: "pub-a", startTime: "2099-01-01T20:00:00Z" } } });
    });
    await mountHost();
    expect(readActivePlan()).toMatchObject({ id, startTime: "2099-01-01T20:00:00Z", role: "host" });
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
  it.each(["lost response", "truncated link", "server error"])("checks the current invite once after a %s", async (failure) => {
    const next = deferred<Response>();
    let reads = 0, writes = 0;
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/session")) return session();
      if (String(input).endsWith("/invite-rotate")) {
        writes++;
        if (failure === "lost response") throw new TypeError("Connection closed");
        return failure === "server error" ? json({}, 503) : json({ inviteToken: "partial" });
      }
      if (String(input) === endpoint && ++reads > 1) return next.promise;
      return json(host());
    });
    await mountHost();
    await click("Make new invite link");
    expect(container.querySelector("input[type=url]")).toBeNull();
    expect(container.querySelector("a[href*='wa.me']")).toBeNull();
    await act(async () => next.resolve(json({ ...host(), token: newToken })));
    expect(container.querySelector<HTMLInputElement>("input[type=url]")?.value).toContain(newToken);
    expect([writes, reads]).toEqual([1, 2]);
  });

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

  it("keeps the latest vote totals when refreshes finish in reverse order", async () => {
    const stale = deferred<Response>();
    let reads = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/session")) return session();
      reads++;
      if (reads === 2) return stale.promise;
      return json(reads === 3 ? { ...host(), shortlist: { ...view, counts: { "pub-a": 2 } } } : host());
    });
    await mountHost();
    await click("Refresh votes");
    await click("Refresh votes");
    await act(async () => stale.resolve(json(host())));
    expect(container.querySelector("ul[aria-label='Vote totals']")?.textContent).toContain("Pub A · 2");
  });
});

it("keeps an old price and budget claim on cached options when the tab resumes", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-06-29T00:00:00Z"));
  const cached: ShortlistOption = {
    ...option,
    listedPint: { priceGbp: 5, pintName: "Lager", observedOn: "2026-01-01", publisher: { label: "Pub menu", url: "https://example.com/menu" } },
    reasons: ["Quiet", "Listed pint meets the per-pint limit"],
  };
  await act(async () => root.render(createElement(ShortlistOptionDetails, { option: cached })));
  expect(container.textContent).toContain("£5");
  vi.setSystemTime(new Date("2029-07-01T00:00:00Z"));
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(container.textContent).toContain("£5");
  expect(container.textContent).toContain("meets the per-pint limit");
});

it("prints a listed pint whose source records no read day", async () => {
  const undated: ShortlistOption = {
    ...option,
    listedPint: { priceGbp: 5, pintName: "Lager", observedOn: null, publisher: { label: "Pub menu", url: "https://example.com/menu" } },
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => json({ drops: [] }));
  const confirmed = { ...view, options: [undated], confirmed: { venueId: "pub-a", startTime: "2099-01-01T19:00:00Z" } };
  await act(async () => root.render(createElement(ConfirmedShortlist, { view: confirmed, priceReporting: true })));
  expect(container.textContent).toContain("Lager · Pint");
});

describe("shortlisted drink prices", () => {
  it("keeps an unknown pub out of the lowest price before and after confirmation", async () => {
    const options = [option, { ...option, venueId: "pub-b", venueName: "Fixture B" }, { ...option, venueId: "pub-c", venueName: "Fixture C" }];
    const shortlist = { ...view, options };
    const drink = { key: "fixture", category: "beer", drinkLabel: "Fixture Moon Ale", serving: "half" };
    const prices = [345, null, 456];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const path = String(input);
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
    await mountHost();
    const disclosure = container.querySelector("details")!;
    await act(async () => {
      disclosure.open = true;
      disclosure.dispatchEvent(new Event("toggle"));
    });
    const picker = disclosure.querySelector("select")!;
    await act(async () => { picker.value = drink.key; picker.dispatchEvent(new Event("change", { bubbles: true })); });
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


it.each([1, 60])("shows a shortlist report for age %s without its date or reporter", async (age) => {
  const now = Date.parse("2026-10-20T12:00:00Z");
  vi.spyOn(Date, "now").mockReturnValue(now);
  const createdAt = new Date(now - age * 86_400_000).toISOString();
  vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ drops: [{
    id: "price-report", venueId: "pub-a", drink: "Guinness", priceGbp: 4.7, measure: "pint",
    status: "visible", provenance: "contributor", visibility: "public", createdAt, handle: "Evidence reporter",
  }] }));
  await act(async () => root.render(createElement(PlanShortlistPrice, { option })));
  const badge = container.querySelector(".priceBadge");
  expect(badge?.textContent).toContain("£4.70");
  expect(badge?.textContent?.includes("may have changed")).toBe(false);
  expect(container.textContent).not.toMatch(/Evidence reporter|2026-10/);
  expect(container.querySelector('a[href*="log=1"]')).not.toBeNull();
});
