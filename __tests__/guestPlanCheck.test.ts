// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { prepareAuthCallbackSession } from "@/lib/authCallbackClient";
import { beginAuthAttempt } from "@/lib/authRedirect";
import { bindDeviceAccountOwner, DEVICE_ACCOUNT_OWNER_KEY, forgetGuestPlanWasCleared, forgetGuestPriceWasCleared, guestPlanClearedFor, guestPriceWasCleared, markGuestTab, noteTypedPlan, readStrangerArrivals, releaseDeviceAccountOwner, setAsideDeviceOwnerPlan } from "@/lib/deviceAccountIdentity";
import { GUEST_PLAN_CHECK_MS, guestPlanCheckedFirst, readGuestPlanCheck } from "@/lib/guestPlanCheck";
import { noteLinkSignIn, noteTabAttempt, noteTabSignIn } from "@/lib/guestPlanProof";
import { noteResetAsked } from "@/lib/passwordResetProof";
import { safeSessionStorage } from "@/lib/safeStorage";
import { normalisePintDropDraft, writePintDropDraft } from "@/lib/pintDropDraft";
import { holdGuestPlanForLink, keepGuestPlanForSignIn, keepTabPlanForSignIn, notePlanLinkOpened, PLAN_LINK_SIGN_IN_KEY, PLAN_SIGN_IN_KEY, showTabPlan } from "@/lib/planSignIn";

const PLAN = "pubmax:plan-draft:v2";
const ROUTE = "pubmax:plan-route-draft:v2";
const token = (userId: string) => `h.${btoa(JSON.stringify({ sub: userId }))}.s`;
const arrive = guestPlanCheckedFirst<{ user: { id: string } }>((_event, session) => {
  if (session) bindDeviceAccountOwner(session.user.id, localStorage, sessionStorage);
});
function proof(userId: string, attempt = "guest-link") {
  noteLinkSignIn(localStorage, attempt, token(userId));
  window.dispatchEvent(new StorageEvent("storage"));
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  markGuestTab(localStorage, sessionStorage);
  sessionStorage.setItem(PLAN, "guest request");
});
afterEach(() => { vi.runAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); });

function askForLink() {
  keepGuestPlanForSignIn(localStorage, sessionStorage);
  noteTabAttempt(sessionStorage, "guest-link", Date.now() + 60 * 60_000);
  holdGuestPlanForLink(localStorage, sessionStorage, "guest-link", Date.now() + 60 * 60_000);
}

it.each([0, 400, 1_500])("keeps the guest's Plan when the proof of their link comes %s ms after the account", (delay) => {
  askForLink();
  arrive("SIGNED_IN", { user: { id: "user-a" } });
  expect(readGuestPlanCheck()).toBe(true);
  vi.advanceTimersByTime(delay);
  proof("user-a");
  expect(readGuestPlanCheck()).toBe(false);
  expect(sessionStorage.getItem(PLAN)).toBe("guest request");
  expect(sessionStorage.getItem("pubmax:tab-account-owner:v1")).toBe("user-a");
});

/** The tab's storage, which can refuse writes or reads, or stop being there. */
function refusingTab() {
  const values = new Map<string, string>();
  const refuse = { writes: false, reads: false, all: false };
  const denied = () => { throw new DOMException("denied", "SecurityError"); };
  const storage = {
    getItem: (key: string) => refuse.reads ? denied() : values.get(key) ?? null,
    setItem: (key: string, value: string) => { if (refuse.writes) denied(); values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
    key: (index: number) => [...values.keys()][index] ?? null, get length() { return values.size; }, clear: () => values.clear(),
  } satisfies Storage;
  vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => refuse.all ? denied() : storage);
  return refuse;
}
const leaveGuestWork = () => {
  markGuestTab(localStorage, safeSessionStorage(), true);
  const session = safeSessionStorage();
  let stored = true;
  try { session!.setItem(PLAN, "guest request"); } catch { stored = false; }
  noteTypedPlan({ stops: [], title: "", conciergeQuery: "guest words" }, stored);
  writePintDropDraft(session, "pub-1", normalisePintDropDraft({ form: { price: "9.99" } })!);
};

it.each((["writes", "reads", "all"] as const).flatMap((kind) => ([["from the start", true], ["part way", false]] as const).flatMap(([when, first]) =>
  [true, false].map((otherFirst) => [kind, when, otherFirst ? "another tab" : "this tab", first, otherFirst] as const))),
)("resets the open forms and says so when the tab's storage refuses %s %s and %s binds the account first", (kind, _when, _who, first, otherFirst) => {
  const refuse = refusingTab();
  if (first) refuse[kind] = true;
  leaveGuestWork();
  refuse[kind] = true;
  if (otherFirst) localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, "user-b");
  const before = readStrangerArrivals();
  bindDeviceAccountOwner("user-b", localStorage, safeSessionStorage());
  expect([readStrangerArrivals() - before, guestPlanClearedFor(), guestPriceWasCleared()]).toEqual([1, "user-b", true]);
  forgetGuestPlanWasCleared();
  forgetGuestPriceWasCleared();
  expect([guestPlanClearedFor(), guestPriceWasCleared()]).toEqual([null, false]);
  // The account's own work after that is not a guest's.
  bindDeviceAccountOwner("user-b", localStorage, safeSessionStorage());
  expect(readStrangerArrivals() - before).toBe(1);
});

it.each([["never comes", () => {}], ["names another account", () => proof("user-a")], ["names another link", () => proof("user-b", "another-link")]])(
  "clears the Plan when the wait ends and the proof %s, and a later proof brings nothing back", (_, meanwhile) => {
    askForLink();
    arrive("SIGNED_IN", { user: { id: "user-b" } });
    meanwhile();
    vi.advanceTimersByTime(GUEST_PLAN_CHECK_MS - 1);
    expect(sessionStorage.getItem("pubmax:tab-account-owner:v1")).toBeNull();
    vi.advanceTimersByTime(1);
    expect(sessionStorage.getItem(PLAN)).toBeNull();
    proof("user-b");
    expect(sessionStorage.getItem(PLAN)).toBeNull();
  },
);

it("gives a phone that slept through the wait one more", () => {
  askForLink();
  arrive("SIGNED_IN", { user: { id: "user-a" } });
  vi.setSystemTime(Date.now() + 10 * 60_000);
  vi.advanceTimersByTime(GUEST_PLAN_CHECK_MS);
  proof("user-a");
  expect(sessionStorage.getItem(PLAN)).toBe("guest request");
});

it.each([["comes", "guest request"], ["never comes", null]] as const)("waits for the link of an owner whose session ended here, when the proof %s", (proves, kept) => {
  sessionStorage.clear();
  localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, "user-a");
  markGuestTab(localStorage, sessionStorage, true);
  setAsideDeviceOwnerPlan(localStorage, sessionStorage, true);
  sessionStorage.setItem(PLAN, "guest request");
  askForLink();
  arrive("SIGNED_IN", { user: { id: "user-a" } });
  expect(readGuestPlanCheck()).toBe(true);
  if (proves === "comes") proof("user-a");
  vi.advanceTimersByTime(GUEST_PLAN_CHECK_MS);
  expect([readGuestPlanCheck(), sessionStorage.getItem(PLAN)]).toEqual([false, kept]);
});

it.each([["oauth", [null, null]], ["otp", ["9.99", "typed here"]], ["magiclink", ["9.99", "typed here"]]] as const)(
  "gives the work in a tab that asked for a reset link to the account of that address only when a link was opened since, not after '%s' in another tab", async (method, left) => {
    const values = new Map<string, string>();
    const asked = {
      getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); }, key: (index: number) => [...values.keys()][index] ?? null, get length() { return values.size; },
    };
    const email = "guest@example.test";
    markGuestTab(localStorage, asked, true);
    await noteResetAsked(localStorage, asked, email);
    asked.setItem("pubmax_pint_drop_draft:pub-1", "9.99");
    asked.setItem(PLAN, "typed here");
    sessionStorage.clear();
    vi.advanceTimersByTime(60_000);
    const accessToken = `h.${btoa(JSON.stringify({ sub: "user-a", email, amr: [{ method, timestamp: 1 }] }))}.s`;
    const auth = { setSession: async () => ({ data: { session: {} }, error: null }) };
    await prepareAuthCallbackSession(auth as never, { accessToken, refreshToken: "r" } as never, true, vi.fn(), vi.fn(), "attempt-of-this-tab");
    bindDeviceAccountOwner("user-a", localStorage, sessionStorage);
    bindDeviceAccountOwner("user-a", localStorage, asked);
    expect([asked.getItem("pubmax_pint_drop_draft:pub-1"), asked.getItem(PLAN)]).toEqual(left);
  },
);

describe("the device's half of the Plan, with no open form to save it again", () => {
  function otherTab(holds: Record<string, string> = {}) {
    const values = new Map(Object.entries(holds));
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    };
  }
  type Tab = ReturnType<typeof otherTab>;
  /** What a planner does when it saves: the device's half is one for every tab. */
  function save(tab: Tab | Storage, route: string) {
    localStorage.setItem(ROUTE, route);
    showTabPlan(localStorage, tab, { [ROUTE]: route });
  }
  beforeEach(() => {
    save(sessionStorage, "guest route");
    askForLink();
  });

  it("stays when the tab that opened the link signs in first", () => {
    const opened = otherTab();
    notePlanLinkOpened(localStorage, opened, { id: "guest-link" });
    noteLinkSignIn(localStorage, "guest-link", token("user-a"));
    bindDeviceAccountOwner("user-a", localStorage, opened);
    expect(localStorage.getItem(ROUTE)).toBe("guest route");
    expect(localStorage.getItem(PLAN_LINK_SIGN_IN_KEY)).toBeNull();
    arrive("SIGNED_IN", { user: { id: "user-a" } });
    expect([localStorage.getItem(ROUTE), sessionStorage.getItem(PLAN)]).toEqual(["guest route", "guest request"]);
  });

  it("goes at once when a stranger signs in, in their own tab or through a link of their own", () => {
    for (const signIn of [
      (tab: Tab) => noteTabSignIn(tab, token("user-b")),
      () => noteLinkSignIn(localStorage, "stranger-link", token("user-b")),
    ]) {
      localStorage.clear();
      save(sessionStorage, "guest route");
      askForLink();
      const tab = otherTab();
      signIn(tab);
      bindDeviceAccountOwner("user-b", localStorage, tab);
      expect(JSON.stringify({ ...localStorage })).not.toContain("guest route");
    }
  });

  it.each(["the asking tab", "the link's tab"])("is the Plan that the asking tab shows, not the one another guest saved later (%s binds last)", (last) => {
    save(sessionStorage, "guest route, edited");
    const stranger = otherTab();
    save(stranger, "somebody else's route");
    noteLinkSignIn(localStorage, "guest-link", token("user-a"));
    const tabs = [otherTab(), sessionStorage];
    for (const tab of last === "the asking tab" ? tabs : tabs.reverse()) bindDeviceAccountOwner("user-a", localStorage, tab);
    expect(localStorage.getItem(ROUTE)).toBe("guest route, edited");
  });

  it("stays for a guest who asks to sign in on any other page, and is not what another guest saved later", () => {
    save(otherTab(), "another guest's route");
    sessionStorage.removeItem(PLAN_SIGN_IN_KEY);
    const asked = beginAuthAttempt("https://pubmaxxing.com/today", undefined, {
      persistentStorage: localStorage, tabStorage: sessionStorage, cryptoProvider: crypto, address: "hash-a",
    });
    expect(asked.ok).toBe(true);
    noteTabSignIn(sessionStorage, token("user-a"));
    bindDeviceAccountOwner("user-a", localStorage, sessionStorage);
    expect([localStorage.getItem(ROUTE), sessionStorage.getItem(PLAN)]).toEqual(["guest route", "guest request"]);
    releaseDeviceAccountOwner(localStorage, sessionStorage);
    expect(JSON.stringify({ ...localStorage })).not.toContain("hash-a");
  });

  /** The guest tapped "Sign in", which opened the sign-in page as a new document, and then another guest saved a route in another tab. */
  function signInPageLoadsAgain() {
    localStorage.removeItem(PLAN_LINK_SIGN_IN_KEY);
    keepTabPlanForSignIn(localStorage, sessionStorage);
    const tab = otherTab({ ...sessionStorage });
    save(otherTab(), "another guest's route");
    return tab;
  }

  it.each([
    ["the mark's time, which a second ask does not extend", (tab: Tab) => {
      vi.setSystemTime(Date.now() + 20 * 60_000);
      keepTabPlanForSignIn(localStorage, tab);
      vi.setSystemTime(Date.now() + 20 * 60_000);
    }],
    ["another account came and left in that tab", (tab: Tab) => {
      noteTabSignIn(tab, token("user-b"));
      bindDeviceAccountOwner("user-b", localStorage, tab);
      releaseDeviceAccountOwner(localStorage, tab);
    }],
  ])("is not for a second guest in that tab after %s", (_, pass) => {
    const tab = signInPageLoadsAgain();
    keepTabPlanForSignIn(localStorage, tab);
    pass(tab);
    keepTabPlanForSignIn(localStorage, tab);
    noteTabSignIn(tab, token("user-c"));
    bindDeviceAccountOwner("user-c", localStorage, tab);
    expect(JSON.stringify({ ...localStorage })).not.toContain("guest route");
  });
});
