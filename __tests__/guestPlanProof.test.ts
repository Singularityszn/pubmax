import { describe, expect, it, vi } from "vitest";

import {
  bindDeviceAccountOwner,
  DEVICE_ACCOUNT_OWNER_KEY,
  dropPlanOfDepartedGuest,
  markGuestTab,
  readStrangerArrivals,
  clearDepartedTabSession,
  releaseDeviceAccountOwner,
  setAsideDeviceOwnerPlan,
} from "@/lib/deviceAccountIdentity";
import { beginAuthAttempt, captureAuthCallback, releaseAuthAttempt } from "@/lib/authRedirect";
import { addressHash, noteLinkSignIn, noteTabAttempt, noteTabSignIn } from "@/lib/guestPlanProof";
import { guestPlanFromLink, holdGuestPlanForLink, holdGuestPlanForTabSignIn, keepGuestPlanForSignIn, notePlanLinkOpened, planActionDefersHandleClaim, PLAN_LINK_SIGN_IN_KEY, preparePlanActionReturn, showTabPlan } from "@/lib/planSignIn";
import { readLegRouteOnMap, showLegRouteOnMap } from "@/lib/legRouteOnMap";
import { ownerPlansToChoose, PLAN_OWNER_HOLD_KEY } from "@/lib/planOwnerHold";
import { noteResetAsked, noteResetSignIn } from "@/lib/passwordResetProof";
import { readOnboardingAlternative } from "@/lib/planOnboardingRecoveryStorage";
import { keepPubImportReview, readPubImportReview } from "@/lib/pubImportReview";

function sweepableStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
    get length() { return values.size; },
    key: (index: number) => [...values.keys()][index] ?? null,
  };
}

describe("a guest's Plan in this tab", () => {
  const token = (userId: string) => `h.${btoa(JSON.stringify({ sub: userId }))}.s`;
  const hour = 60 * 60_000;
  const ROUTE = "pubmax:plan-route-draft:v2";
  function guestTab(asked: boolean) {
    const local = sweepableStorage({ "pubmax:plan-route-draft:v2": "guest route" });
    const session = sweepableStorage({ "pubmax:plan-draft:v2": "guest request" });
    markGuestTab(local, session);
    showTabPlan(local, session, { "pubmax:plan-route-draft:v2": "guest route" });
    if (asked) {
      keepGuestPlanForSignIn(local, session);
      noteTabAttempt(session, "guest-link", Date.now() + hour);
    }
    return { local, session };
  }
  /** Another tab on the device signs `userId` in and binds first, or has not bound yet. */
  function otherTabBinds(local: ReturnType<typeof sweepableStorage>, userId: string, first: boolean) {
    if (first) bindDeviceAccountOwner(userId, local, sweepableStorage());
  }

  it.each([[false, true], [false, false], [true, true], [true, false]])(
    "never reaches an account that signs in from another tab (asked to sign in: %s, that tab binds first: %s)",
    (asked, first) => {
      const { local, session } = guestTab(asked);
      noteLinkSignIn(local, "somebody-elses-link", token("user-b"));
      otherTabBinds(local, "user-b", first);
      expect(bindDeviceAccountOwner("user-b", local, session)).toBe(true);
      expect(session.getItem("pubmax:plan-draft:v2")).toBeNull();
      expect(local.getItem("pubmax:plan-route-draft:v2")).toBeNull();
    },
  );

  it.each([[true, true], [false, false]])("gives the pub list a guest imported only to the account this tab signs in (this tab: %s)", (here, given) => {
    const { local, session } = guestTab(true);
    keepPubImportReview(session, { importId: "list", source: null, items: [], truncated: false });
    if (here) noteTabSignIn(session, token("user-b"));
    bindDeviceAccountOwner("user-b", local, session);
    expect(readPubImportReview(session, "user-b") !== null).toBe(given);
  });

  it.each([true, false])("clears a stranger's Plan and their other unfinished work (that tab binds first: %s)", (first) => {
    const { local, session } = guestTab(false);
    const others = { "pubmax_pint_drop_draft:pub-1": "6.40", "pubmax:referral-follow-handle": "sam" };
    for (const [key, value] of Object.entries(others)) session.setItem(key, value);
    otherTabBinds(local, "user-b", first);
    bindDeviceAccountOwner("user-b", local, session);
    expect(session.getItem("pubmax:plan-draft:v2")).toBeNull();
    for (const key of Object.keys(others)) expect(session.getItem(key)).toBeNull();
    expect(session.getItem("pubmax:guest-price-cleared:v1")).toBe("1");
  });

  it.each(["this tab", "another tab"])("says the price was cleared only until the account that came signs out in %s", (where) => {
    const { local, session } = guestTab(false);
    session.setItem("pubmax_pint_drop_draft:pub-1", "6.40");
    otherTabBinds(local, "user-b", true);
    bindDeviceAccountOwner("user-b", local, session);
    expect(session.getItem("pubmax:guest-price-cleared:v1")).toBe("1");
    if (where === "this tab") releaseDeviceAccountOwner(local, session);
    else {
      releaseDeviceAccountOwner(local, sweepableStorage());
      clearDepartedTabSession(session);
    }
    expect(session.getItem("pubmax:guest-price-cleared:v1")).toBeNull();
  });

  it("does not pass the note of one account's arrival to the next account that switches in directly", () => {
    const { local, session } = guestTab(false);
    session.setItem("pubmax_pint_drop_draft:pub-1", "6.40");
    bindDeviceAccountOwner("user-b", local, session);
    bindDeviceAccountOwner("user-c", local, session);
    expect(session.getItem("pubmax:guest-price-cleared:v1")).toBeNull();
  });

  it.each([true, false])("keeps the price draft of the guest who signs in on this tab (another tab binds first: %s)", (first) => {
    const { local, session } = guestTab(false);
    session.setItem("pubmax_pint_drop_draft:pub-1", "6.40");
    noteTabSignIn(session, token("user-a"));
    otherTabBinds(local, "user-a", first);
    bindDeviceAccountOwner("user-a", local, session);
    expect(session.getItem("pubmax_pint_drop_draft:pub-1")).toBe("6.40");
    expect(session.getItem("pubmax:guest-price-cleared:v1")).toBeNull();
  });

  it("stays with the guest who signs in on this tab, whatever another guest saved on the device since", () => {
    const { local, session } = guestTab(true);
    local.setItem("pubmax:plan-route-draft:v2", "somebody else's route");
    noteTabSignIn(session, token("user-a"));
    bindDeviceAccountOwner("user-a", local, session);
    expect(session.getItem("pubmax:plan-draft:v2")).toBe("guest request");
    expect(local.getItem("pubmax:plan-route-draft:v2")).toBe("guest route");
  });

  it.each([true, false])("stays with the guest whose own emailed link opens in another tab (that tab binds first: %s)", (first) => {
    const { local, session } = guestTab(true);
    noteLinkSignIn(local, "guest-link", token("user-a"));
    otherTabBinds(local, "user-a", first);
    bindDeviceAccountOwner("user-a", local, session);
    expect(session.getItem("pubmax:plan-draft:v2")).toBe("guest request");
  });

  /** Two tabs of the device each wait to sign in with a Plan. The first hears of the account before the one that made it. */
  function firstTabBinds(proof: "second tab" | "nobody") {
    const { local, session: first } = guestTab(true);
    const second = sweepableStorage({ "pubmax:plan-draft:v2": "second request" });
    markGuestTab(local, second);
    showTabPlan(local, second, { [ROUTE]: "second route" });
    keepGuestPlanForSignIn(local, second, { id: "save", path: "/plan", at: Date.now() });
    if (proof === "second tab") noteTabSignIn(second, token("user-a"));
    bindDeviceAccountOwner("user-a", local, first);
    expect([first.getItem("pubmax:plan-draft:v2"), local.getItem(ROUTE)]).toEqual([null, null]);
    return { local, second };
  }

  it("comes back with its pending Save when another tab without proof bound the device first, and only once", () => {
    const { local, second } = firstTabBinds("second tab");
    bindDeviceAccountOwner("user-a", local, second);
    expect([second.getItem("pubmax:plan-draft:v2"), local.getItem(ROUTE)]).toEqual(["second request", "second route"]);
    expect(planActionDefersHandleClaim(second, "user-a")).toBe(true);
    bindDeviceAccountOwner("user-b", local, second);
    expect([second.getItem("pubmax:plan-draft:v2"), local.getItem(ROUTE)]).toEqual([null, null]);
  });

  /** Another tab is another process: it can still read the device as it was before this moment, and its writes land later. */
  function behind(local: ReturnType<typeof sweepableStorage>) {
    const before = new Map(Array.from({ length: local.length }, (_, index) => local.key(index)!).map((key) => [key, local.getItem(key)!]));
    return {
      ...sweepableStorage(), getItem: (key: string) => before.get(key) ?? null,
      setItem: (key: string, value: string) => { before.set(key, value); local.setItem(key, value); },
      removeItem: (key: string) => { before.delete(key); local.removeItem(key); },
    };
  }

  it.each(["user-a", "user-b"])("stays on the device when a tab without proof binds at the same moment, for the account of this tab only (that tab binds %s)", (other) => {
    const { local, session } = guestTab(true);
    noteTabSignIn(session, token("user-a"));
    holdGuestPlanForTabSignIn(local, session, token("user-a"));
    const elsewhere = behind(local);
    bindDeviceAccountOwner("user-a", local, session);
    bindDeviceAccountOwner(other, elsewhere, sweepableStorage());
    expect(local.getItem(ROUTE)).toBe(other === "user-a" ? "guest route" : null);
  });

  it("never passes the route of a sign-in that a closed page cut short to the next account, whose own route is held instead", () => {
    const { local, session } = guestTab(true);
    noteTabSignIn(session, token("user-a"));
    holdGuestPlanForTabSignIn(local, session, token("user-a"));
    // The page is gone before the session was installed, so nothing took the route back.
    const next = sweepableStorage();
    markGuestTab(local, next);
    showTabPlan(local, next, { [ROUTE]: "next route" });
    keepGuestPlanForSignIn(local, next);
    noteTabSignIn(next, token("user-b"));
    holdGuestPlanForTabSignIn(local, next, token("user-b"));
    expect(guestPlanFromLink(local, next, "user-b")?.local).toEqual({ [ROUTE]: "next route" });
    const other = sweepableStorage();
    bindDeviceAccountOwner("user-b", local, other);
    expect(local.getItem(ROUTE)).toBe("next route");
    expect(JSON.stringify([...Array(local.length).keys()].map((index) => local.getItem(local.key(index)!)))).not.toContain("guest route");
  });

  it.each(["sign-in", "emailed link"])("is the newer one when the same person signs in after a closed page cut their %s short, and its Save goes out", (cut) => {
    const { local, session } = guestTab(true);
    if (cut === "sign-in") holdGuestPlanForTabSignIn(local, session, token("user-a"));
    else {
      holdGuestPlanForLink(local, session, "guest-link", Date.now() + hour);
      noteLinkSignIn(local, "guest-link", token("user-a"));
    }
    const next = sweepableStorage({ "pubmax:plan-draft:v2": "newer request" });
    markGuestTab(local, next);
    showTabPlan(local, next, { [ROUTE]: "newer route" });
    keepGuestPlanForSignIn(local, next, { id: "save", path: "/plan", at: Date.now() });
    noteTabSignIn(next, token("user-a"));
    holdGuestPlanForTabSignIn(local, next, token("user-a"));
    bindDeviceAccountOwner("user-a", local, sweepableStorage());
    bindDeviceAccountOwner("user-a", local, next);
    expect([local.getItem(ROUTE), planActionDefersHandleClaim(next, "user-a")]).toEqual(["newer route", true]);
  });

  it("stays in the tab that asked for the link when the link opens in a tab with a Plan of its own", () => {
    const { local, session } = guestTab(true);
    holdGuestPlanForLink(local, session, "guest-link", Date.now() + hour);
    noteLinkSignIn(local, "guest-link", token("user-a"));
    const opened = sweepableStorage();
    markGuestTab(local, opened);
    showTabPlan(local, opened, { [ROUTE]: "opened route" });
    keepGuestPlanForSignIn(local, opened);
    holdGuestPlanForTabSignIn(local, opened, token("user-a"));
    bindDeviceAccountOwner("user-a", local, session);
    expect(session.getItem("pubmax:plan-draft:v2")).toBe("guest request");
  });

  it("gives a tab without proof nothing on a device that the account already bound", () => {
    const { local, second } = firstTabBinds("nobody");
    bindDeviceAccountOwner("user-a", local, second);
    expect([second.getItem("pubmax:plan-draft:v2"), local.getItem(ROUTE)]).toEqual([null, null]);
    expect(planActionDefersHandleClaim(second, "user-a")).toBe(false);
  });

  it("replaces no route that the account already has on the device, and saves nothing by itself", () => {
    const { local, second } = firstTabBinds("second tab");
    local.setItem(ROUTE, "the account's route");
    bindDeviceAccountOwner("user-a", local, second);
    expect(local.getItem(ROUTE)).toBe("the account's route");
    expect(planActionDefersHandleClaim(second, "user-a")).toBe(false);
  });

  it("puts no route back from the tab that asked, once the tab of the link has saved the Plan and cleared it", () => {
    const { local, session } = guestTab(true);
    noteLinkSignIn(local, "guest-link", token("user-a"));
    otherTabBinds(local, "user-a", true);
    local.removeItem(ROUTE);
    bindDeviceAccountOwner("user-a", local, session);
    expect(local.getItem(ROUTE)).toBeNull();
  });

  it("does not count a link that this tab asked for more than an hour ago", () => {
    const { local, session } = guestTab(true);
    noteTabAttempt(session, "guest-link", Date.now() - 1);
    noteLinkSignIn(local, "guest-link", token("user-a"));
    bindDeviceAccountOwner("user-a", local, session);
    expect(session.getItem("pubmax:plan-draft:v2")).toBeNull();
  });

  it.each([["this tab's own save", "2026-12-21T13:00:00.000Z", true], ["another guest's save", "2026-12-21T13:05:00.000Z", false]])(
    "after a reload on another page, takes only the save that this tab's draft names (the device has %s)", (_, savedAt, kept) => {
      const reference = { savedAt: "2026-12-21T13:00:00.000Z", operationKey: "create-1" };
      const route = JSON.stringify({ savedAt, createOperationKey: "create-1" });
      const answers = JSON.stringify({ savedAt, routeReference: reference });
      const local = sweepableStorage({ "pubmaxx:plan-route-draft:v1": route, "pubmax:plan-intake:v1": answers });
      const session = sweepableStorage({ "pubmax:plan-draft:v2": JSON.stringify({ draft: { routeReference: reference } }) });
      keepGuestPlanForSignIn(local, session);
      noteTabSignIn(session, token("user-a"));
      bindDeviceAccountOwner("user-a", local, session);
      expect([local.getItem("pubmaxx:plan-route-draft:v1"), local.getItem("pubmax:plan-intake:v1")]).toEqual(kept ? [route, answers] : [null, null]);
    },
  );

  it("still waits for the link that A asked for when a sign-in in another tab fails", () => {
    const { local, session } = guestTab(true);
    holdGuestPlanForLink(local, session, "guest-link", Date.now() + hour);
    noteLinkSignIn(local, "earlier-link", token("user-c"));
    const before = local.getItem("pubmax:link-sign-in:v1");
    const other = guestTab(false).session;
    showTabPlan(local, other, { [ROUTE]: "other route" });
    keepGuestPlanForSignIn(local, other);
    holdGuestPlanForTabSignIn(local, other, token("user-b"))();
    expect(local.getItem("pubmax:link-sign-in:v1")).toBe(before);
    expect(guestPlanFromLink(local, null, "user-b")).toBeNull();
    noteLinkSignIn(local, "guest-link", token("user-a"));
    expect(guestPlanFromLink(local, null, "user-a")?.local).toEqual({ [ROUTE]: "guest route" });
  });

  it("of B never opens from the link that A still waits for, when B's page closes in the middle of their own sign-in", () => {
    const { local, session } = guestTab(true);
    holdGuestPlanForLink(local, session, "guest-link", Date.now() + hour);
    const other = guestTab(false).session;
    other.setItem("pubmax:plan-draft:v2", "B request");
    showTabPlan(local, other, { [ROUTE]: "B route" });
    keepGuestPlanForSignIn(local, other);
    holdGuestPlanForTabSignIn(local, other, token("user-b"));
    const opened = sweepableStorage();
    notePlanLinkOpened(local, opened, { id: "guest-link" });
    noteLinkSignIn(local, "guest-link", token("user-a"));
    bindDeviceAccountOwner("user-a", local, opened);
    expect([opened.getItem("pubmax:plan-draft:v2"), local.getItem(ROUTE)]).toEqual([null, null]);
  });

  it("is not in a copied tab that never showed it, even when that tab signs in", () => {
    const { local, session } = guestTab(false);
    const copied = sweepableStorage({ "pubmax:tab-sign-in:v1": session.getItem("pubmax:tab-sign-in:v1")! });
    keepGuestPlanForSignIn(local, copied);
    noteTabSignIn(copied, token("user-b"));
    bindDeviceAccountOwner("user-b", local, copied);
    expect(local.getItem("pubmax:plan-route-draft:v2")).toBeNull();
  });

  it("refuses to leave for sign-in when the tab cannot store it, and changes nothing", () => {
    const { local, session } = guestTab(false);
    const full = { ...session, setItem: () => { throw new DOMException("full", "QuotaExceededError"); } };
    showTabPlan(local, full, { "pubmax:plan-route-draft:v2": "guest route" });
    expect(keepGuestPlanForSignIn(local, full)).toBe(false);
    expect([local.getItem("pubmax:plan-route-draft:v2"), session.getItem("pubmax:plan-draft:v2")]).toEqual(["guest route", "guest request"]);
  });

  it("gives nothing from a tab that was closed while an account came and went, and keeps what is planned there next", () => {
    const { local, session } = guestTab(true);
    const other = sweepableStorage();
    bindDeviceAccountOwner("user-b", local, other);
    releaseDeviceAccountOwner(local, other);
    dropPlanOfDepartedGuest(local, session, false);
    expect(session.getItem("pubmax:plan-draft:v2")).toBeNull();
    keepGuestPlanForSignIn(local, session);
    expect(session.getItem("pubmax:plan-sign-in:v1")).not.toContain("guest route");
    session.setItem("pubmax:plan-draft:v2", "next request");
    dropPlanOfDepartedGuest(local, session, false);
    expect(session.getItem("pubmax:plan-draft:v2")).toBe("next request");
  });

  it("goes as soon as another tab stamps the device, before this tab hears of the session", () => {
    const { local, session } = guestTab(false);
    otherTabBinds(local, "user-b", true);
    dropPlanOfDepartedGuest(local, session, true);
    expect(session.getItem("pubmax:plan-draft:v2")).toBeNull();
  });

  it("never reaches B when a visitor made it in a tab that the signed-out owner used before", () => {
    const local = sweepableStorage({ [DEVICE_ACCOUNT_OWNER_KEY]: "user-a" });
    const session = sweepableStorage({ "pubmax:tab-account-owner:v1": "user-a" });
    markGuestTab(local, session);
    setAsideDeviceOwnerPlan(local, session);
    session.setItem("pubmax:plan-draft:v2", "visitor request");
    const before = readStrangerArrivals();
    otherTabBinds(local, "user-b", true);
    bindDeviceAccountOwner("user-b", local, session);
    expect(session.getItem("pubmax:plan-draft:v2")).toBeNull();
    // The open form resets on this count, so B never sees the visitor's stops.
    expect(readStrangerArrivals()).toBe(before + 1);
  });

  describe("made by a visitor after the owner's session ended by itself", () => {
    const REQUEST = "pubmax:plan-draft:v2";
    const PRICE = "pubmax_pint_drop_draft:pub-1";
    const ASKED = "pubmax:ask-plan-draft:v1";
    const HELD = "pubmax:pub-import-review:v1";
    /** The owner's Plan is on the device and in their tab when the page finds that nobody is signed in. */
    function visitorPlans(state: "ended" | "unavailable" | "unavailable, then ended" = "ended", ownPlan = true) {
      const local = sweepableStorage({ [DEVICE_ACCOUNT_OWNER_KEY]: "user-a", ...(ownPlan && { [ROUTE]: "A route" }) });
      const session = sweepableStorage({ "pubmax:tab-account-owner:v1": "user-a", ...(ownPlan && { [REQUEST]: "A request" }), [ASKED]: "A asked Pal" });
      session.setItem(HELD, JSON.stringify({ at: Date.now(), owner: "user-a", review: { importId: "A list", items: [] } }));
      if (state !== "ended") markGuestTab(local, session);
      setAsideDeviceOwnerPlan(local, session, state === "ended");
      visitorTypes(local, session);
      if (state === "unavailable, then ended") setAsideDeviceOwnerPlan(local, session, true);
      if (state !== "unavailable") markGuestTab(local, session, true);
      return { local, session };
    }
    function visitorTypes(local: ReturnType<typeof sweepableStorage>, tab: ReturnType<typeof sweepableStorage>) {
      local.setItem(ROUTE, "visitor route");
      tab.setItem(REQUEST, "visitor request");
      tab.setItem(PRICE, "9.99");
      showTabPlan(local, tab, { [ROUTE]: "visitor route" });
    }
    /** The previous build wrote no `aside` note. */
    function inOldFormat(tab: ReturnType<typeof sweepableStorage>) {
      const { owner, front } = JSON.parse(tab.getItem(PLAN_OWNER_HOLD_KEY)!);
      tab.setItem(PLAN_OWNER_HOLD_KEY, JSON.stringify({ owner, front }));
    }
    /** Refuses a value that needs more room, and takes back one that was there, as `commit` does to undo its writes. */
    function fullStorage(store: ReturnType<typeof sweepableStorage>) {
      const had = new Set(Array.from({ length: store.length }, (_, index) => store.getItem(store.key(index)!)));
      return { ...store, get length() { return store.length; }, setItem: (key: string, value: string) => {
        if (!had.has(value) && value.length > (store.getItem(key)?.length ?? 0)) throw new DOMException("full", "QuotaExceededError");
        store.setItem(key, value);
      } };
    }
    const inTab = (local: ReturnType<typeof sweepableStorage>, tab: ReturnType<typeof sweepableStorage>) => [local.getItem(ROUTE), tab.getItem(REQUEST), tab.getItem(PRICE)];

    it.each([["ended", true], ["ended", false], ["unavailable, then ended", true]] as const)(
      "never reaches the owner who signs in from another tab, and the owner's own Plan comes back (session %s, that tab binds first: %s)", (state, first) => {
        const { local, session } = visitorPlans(state);
        const before = readStrangerArrivals();
        otherTabBinds(local, "user-a", first);
        showLegRouteOnMap({ legKey: "visitor>way", option: { id: "walk", kind: "walk", minutes: 6, farePence: 0, fareLevel: null, walkMetres: null, parts: [], estimate: false, fastest: true, cheapest: true } });
        bindDeviceAccountOwner("user-a", local, session);
        expect(readLegRouteOnMap()).toBeNull();
        expect(inTab(local, session)).toEqual(["A route", "A request", null]);
        expect([session.getItem(ASKED), readPubImportReview(session, "user-a")?.importId]).toEqual(["A asked Pal", "A list"]);
        expect(JSON.stringify([local, session].map((store) => Array.from({ length: store.length }, (_, index) => store.getItem(store.key(index)!))))).not.toContain("visitor");
        expect([session.getItem("pubmax:guest-plan-cleared:v1"), session.getItem("pubmax:guest-price-cleared:v1"), readStrangerArrivals() - before]).toEqual(["user-a", "1", 1]);
      });

    it("stays through a reload while nobody is signed in, and goes at the load that finds the owner's session", () => {
      const { local, session } = visitorPlans();
      dropPlanOfDepartedGuest(local, session, false);
      expect(inTab(local, session)).toEqual(["visitor route", "visitor request", "9.99"]);
      dropPlanOfDepartedGuest(local, session, false, "user-a");
      expect([session.getItem(REQUEST), session.getItem(PRICE)]).toEqual([null, null]);
      bindDeviceAccountOwner("user-a", local, session);
      expect(inTab(local, session)).toEqual(["A route", "A request", null]);
    });

    it.each([
      ["the owner signed in, out and in again in another tab", (local: ReturnType<typeof sweepableStorage>) => {
        const tab = sweepableStorage();
        bindDeviceAccountOwner("user-a", local, tab);
        releaseDeviceAccountOwner(local, tab);
        bindDeviceAccountOwner("user-a", local, tab);
      }],
      ["the browser lost the device's records", (local: ReturnType<typeof sweepableStorage>) => {
        for (const key of Array.from({ length: local.length }, (_, index) => local.key(index)!)) local.removeItem(key);
        bindDeviceAccountOwner("user-a", local, sweepableStorage());
      }],
      ["the owner's session ended a second time in another tab", (local: ReturnType<typeof sweepableStorage>) => {
        const tab = sweepableStorage();
        bindDeviceAccountOwner("user-a", local, tab);
        setAsideDeviceOwnerPlan(local, tab, true);
        markGuestTab(local, tab, true);
        visitorTypes(local, tab);
        bindDeviceAccountOwner("user-a", local, tab);
      }],
    ])("never comes back in a tab that slept while %s", (_, meanwhile) => {
      for (const atLoad of [true, false]) for (const ownPlan of [true, false]) {
        const { local, session } = visitorPlans("ended", ownPlan);
        meanwhile(local);
        if (atLoad) dropPlanOfDepartedGuest(local, session, false, "user-a");
        bindDeviceAccountOwner("user-a", local, session);
        const stored = JSON.stringify([local, session].map((store) => Array.from({ length: store.length }, (_, index) => store.getItem(store.key(index)!))));
        expect(stored).not.toContain("visitor");
        expect([session.getItem("pubmax:guest-plan-cleared:v1"), ownerPlansToChoose(local as unknown as Storage, session as unknown as Storage, "user-a")]).toEqual(["user-a", null]);
        // What the owner types here now is theirs, also when the next departure cannot set it aside.
        session.setItem(REQUEST, "A new request");
        setAsideDeviceOwnerPlan(fullStorage(local), session, true);
        markGuestTab(local, session, true);
        bindDeviceAccountOwner("user-a", local, session);
        expect(session.getItem(REQUEST)).toBe("A new request");
      }
    });

    it.each([true, false])("never reaches the owner in a discarded tab that the previous build left, with an own Plan: %s", (ownPlan) => {
      const { local, session } = visitorPlans("ended", ownPlan);
      inOldFormat(session);
      bindDeviceAccountOwner("user-a", local, sweepableStorage());
      dropPlanOfDepartedGuest(local, session, false, "user-a");
      bindDeviceAccountOwner("user-a", local, session);
      expect(inTab(local, session)).toEqual(ownPlan ? ["A route", "A request", null] : [null, null, null]);
      expect(session.getItem("pubmax:guest-plan-cleared:v1")).toBe("user-a");
    });

    it.each([
      ["the device is full", true, false], ["the tab is full", false, true], ["both are full", true, true],
    ])("leaves the owner's own request in a tab that the previous build left, when %s", (_, deviceFull, tabFull) => {
      for (const otherTabLeft of [true, false]) {
        const local = sweepableStorage({ [DEVICE_ACCOUNT_OWNER_KEY]: "user-a", [ROUTE]: "A route" });
        const session = sweepableStorage({ "pubmax:tab-account-owner:v1": "user-a", [REQUEST]: "A request" });
        setAsideDeviceOwnerPlan(local, session, true);
        bindDeviceAccountOwner("user-a", local, session);
        inOldFormat(session);
        if (otherTabLeft) setAsideDeviceOwnerPlan(local, sweepableStorage(), true);
        setAsideDeviceOwnerPlan(deviceFull ? fullStorage(local) : local, tabFull ? fullStorage(session) : session, true);
        markGuestTab(local, session, true);
        bindDeviceAccountOwner("user-a", local, session);
        expect(inTab(local, session)).toEqual(["A route", "A request", null]);
      }
    });

    it("gives way to what the owner types after a return to a full tab", () => {
      const { local, session } = visitorPlans();
      const other = sweepableStorage();
      bindDeviceAccountOwner("user-a", local, other);
      releaseDeviceAccountOwner(local, other);
      bindDeviceAccountOwner("user-a", local, other);
      bindDeviceAccountOwner("user-a", local, fullStorage(session));
      session.setItem(REQUEST, "A new request");
      setAsideDeviceOwnerPlan(fullStorage(local), fullStorage(session), true);
      markGuestTab(local, session, true);
      bindDeviceAccountOwner("user-a", local, session);
      expect(session.getItem(REQUEST)).toBe("A new request");
    });

    it("can be the owner's own when the session check only failed, so it stays", () => {
      const { local, session } = visitorPlans("unavailable");
      dropPlanOfDepartedGuest(local, session, false, "user-a");
      bindDeviceAccountOwner("user-a", local, session);
      expect(inTab(local, session)).toEqual(["visitor route", "visitor request", "9.99"]);
    });

    it.each([true, false])("stays with the owner who signs in on that tab, whichever tab binds first (another tab: %s)", (first) => {
      const { local, session } = visitorPlans();
      local.setItem(ROUTE, "a second visitor's route");
      keepGuestPlanForSignIn(local, session);
      noteTabSignIn(session, token("user-a"));
      holdGuestPlanForTabSignIn(local, session, token("user-a"));
      otherTabBinds(local, "user-a", first);
      bindDeviceAccountOwner("user-a", local, session);
      expect(inTab(local, session)).toEqual(["visitor route", "visitor request", "9.99"]);
      expect(ownerPlansToChoose(local as unknown as Storage, session as unknown as Storage, "user-a")?.waiting.records).toMatchObject({ [ROUTE]: "A route", [REQUEST]: "A request" });
    });

    it("is not what the owner gets in the tab that they sign in from, when that tab shows no Plan", () => {
      const { local } = visitorPlans();
      const tab = sweepableStorage();
      markGuestTab(local, tab, true);
      noteTabSignIn(tab, token("user-a"));
      bindDeviceAccountOwner("user-a", local, tab);
      expect(local.getItem(ROUTE)).toBe("A route");
      expect(ownerPlansToChoose(local as unknown as Storage, tab as unknown as Storage, "user-a")).toBeNull();
    });

    it.each([
      ["the device is full", true, false], ["the tab is full", false, true], ["both are full", true, true],
    ])("never takes the owner's own request with it when %s and that could not be set aside", (_, deviceFull, tabFull) => {
      for (const departures of [1, 2]) {
        const local = sweepableStorage({ [DEVICE_ACCOUNT_OWNER_KEY]: "user-a", [ROUTE]: "A route" });
        const session = sweepableStorage({ "pubmax:tab-account-owner:v1": "user-a", [REQUEST]: "A request" });
        // An earlier departure that worked says nothing about this one.
        if (departures === 2) { setAsideDeviceOwnerPlan(local, session, true); bindDeviceAccountOwner("user-a", local, session); }
        setAsideDeviceOwnerPlan(deviceFull ? fullStorage(local) : local, tabFull ? fullStorage(session) : session, true);
        markGuestTab(local, session, true);
        session.setItem(PRICE, "9.99");
        bindDeviceAccountOwner("user-a", local, session);
        expect(inTab(local, session)).toEqual(["A route", "A request", null]);
      }
    });
  });

  describe("in the new tab that an emailed link opens", () => {
    const REQUEST = "pubmax:plan-draft:v2";
    const lockManager = { request: async (_name: string, run: () => void) => run() } as unknown as LockManager;
    type Store = ReturnType<typeof sweepableStorage>;
    const list = { importId: "list", source: null, items: [], truncated: false };
    const addressOf = (userId: string) => `address of ${userId}`;
    function askForLink(local: Store, session: Store, from = "Lock it in", address = addressOf("user-a")) {
      const next = from === "Lock it in" ? preparePlanActionReturn(local, session, new URL("https://pubmaxxing.com/plan"))! : "/plan";
      const attempt = beginAuthAttempt("https://pubmaxxing.com/login", next, { persistentStorage: local, tabStorage: session, cryptoProvider: crypto, address });
      if (!attempt.ok) throw new Error(attempt.message);
      return attempt.id;
    }
    async function openLink(local: Store, attempt: string, userId: string | null, tab = sweepableStorage(), address = addressOf(userId ?? "")) {
      const answer = userId ? `access_token=${token(userId)}&refresh_token=r` : "error=access_denied&error_code=otp_expired";
      const captured = await captureAuthCallback(`https://pubmaxxing.com/plan?_authCallback=1&_authAttempt=${attempt}#${answer}`, { persistentStorage: local, tabStorage: tab, lockManager });
      if (userId) {
        noteLinkSignIn(local, attempt, token(userId), address);
        noteTabSignIn(tab, token(userId), address);
        holdGuestPlanForTabSignIn(local, tab, token(userId), address);
        bindDeviceAccountOwner(userId, local, tab);
      }
      captured?.releaseCoordination();
      releaseAuthAttempt(attempt, local, tab);
      return tab;
    }

    it("is there as the guest last left it, with their imported pub list, in both tabs", async () => {
      const { local, session } = guestTab(false);
      keepPubImportReview(session, list);
      const link = askForLink(local, session);
      session.setItem(REQUEST, "guest request, changed since");
      showTabPlan(local, session, { "pubmax:plan-route-draft:v2": "guest route" });
      local.setItem("pubmax:plan-route-draft:v2", "somebody else's route");
      const opened = await openLink(local, link, "user-a");
      bindDeviceAccountOwner("user-a", local, session);
      expect([opened.getItem(REQUEST), session.getItem(REQUEST)]).toEqual(["guest request, changed since", "guest request, changed since"]);
      expect([opened, session].map((tab) => readPubImportReview(tab, "user-a")?.importId)).toEqual(["list", "list"]);
      expect(local.getItem("pubmax:plan-route-draft:v2")).toBe("guest route");
      expect(local.getItem(PLAN_LINK_SIGN_IN_KEY)).toBeNull();
      // Only the tab that asked owes the pending Save.
      expect(planActionDefersHandleClaim(opened, "user-a")).toBe(false);
    });

    it("is there after the tab of an expired link asked for another one, and not before", async () => {
      const { local, session } = guestTab(false);
      const failed = await openLink(local, askForLink(local, session), null);
      expect([failed.getItem(REQUEST), session.getItem(REQUEST)]).toEqual([null, "guest request"]);
      const opened = await openLink(local, askForLink(local, failed, "the failed link"), "user-a");
      expect(opened.getItem(REQUEST)).toBe("guest request");
      expect(local.getItem("pubmax:plan-route-draft:v2")).toBe("guest route");
    });

    it.each(["a link that failed", "a link that failed, with no request yet", "a sign-in that a reload cut short"])("is the one that the asking tab shows now, not the one from before %s in it", async (earlier) => {
      const { local, session } = guestTab(false);
      let tab = session;
      if (earlier !== "a sign-in that a reload cut short") tab = await openLink(local, askForLink(local, session), null);
      else {
        keepGuestPlanForSignIn(local, session);
        holdGuestPlanForTabSignIn(local, session, token("user-a"));
      }
      const request = earlier.endsWith("no request yet") ? null : "newer request";
      if (request) tab.setItem(REQUEST, request);
      local.setItem(ROUTE, "newer route");
      showTabPlan(local, tab, { [ROUTE]: "newer route" });
      keepGuestPlanForSignIn(local, tab);
      const opened = await openLink(local, askForLink(local, tab), "user-a");
      expect([opened.getItem(REQUEST), local.getItem(ROUTE)]).toEqual([request, "newer route"]);
    });

    it("is there whichever tab signs in first, and a stranger in the tab of a failed link gets nothing", async () => {
      const { local, session } = guestTab(false);
      keepPubImportReview(session, list);
      const link = askForLink(local, session);
      const opened = sweepableStorage();
      notePlanLinkOpened(local, opened, { id: link });
      noteLinkSignIn(local, link, token("user-a"));
      bindDeviceAccountOwner("user-a", local, session);
      bindDeviceAccountOwner("user-a", local, opened);
      expect([opened.getItem(REQUEST), local.getItem(PLAN_LINK_SIGN_IN_KEY)]).toEqual(["guest request", null]);
      expect(readPubImportReview(opened, "user-a")?.importId).toBe("list");

      const later = guestTab(false);
      const failed = await openLink(later.local, askForLink(later.local, later.session), null);
      noteTabSignIn(failed, token("user-b"));
      bindDeviceAccountOwner("user-b", later.local, failed);
      expect([failed.getItem(REQUEST), later.local.getItem("pubmax:plan-route-draft:v2")]).toEqual([null, null]);
    });

    it.each([
      ["a visitor's work", "opened a link before this request", [null, null]],
      ["a visitor's work", "opened a link before this request, and has a Plan where they sign in", [null, null]],
      ["a visitor's work", "never opened a link, and has a Plan where they sign in", [null, null]],
      ["the guest's own work", "opens the link of an earlier request to the same address", ["9.99", "typed here"]],
      ["the guest's own work", "opens the link in a tab that has a Plan", ["9.99", "typed here"]],
    ] as const)("treats what the asking tab holds as %s when the account %s", async (_, how, left) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        const PRICE = "pubmax_pint_drop_draft:pub-1";
        const local = sweepableStorage();
        const minutes = (count: number) => vi.setSystemTime(Date.now() + count * 60_000);
        if (how.startsWith("opened a link before")) {
          await openLink(local, askForLink(local, sweepableStorage(), "the header"), "user-a");
          minutes(5);
          bindDeviceAccountOwner("user-b", local, sweepableStorage());
        }
        const session = sweepableStorage();
        markGuestTab(local, session, true);
        const first = askForLink(local, session, "the header");
        minutes(1);
        if (how.includes("an earlier request")) askForLink(local, session, "the header");
        session.setItem(PRICE, "9.99");
        session.setItem(REQUEST, "typed here");
        local.setItem(ROUTE, "guest route");
        showTabPlan(local, session, { [ROUTE]: "guest route" });
        minutes(5);
        const other = sweepableStorage();
        if (how.includes("has a Plan")) {
          other.setItem(REQUEST, "their other request");
          showTabPlan(local, other, { [ROUTE]: "guest route" });
          keepGuestPlanForSignIn(local, other);
        }
        if (how.startsWith("opens the link")) await openLink(local, first, "user-a", other);
        else {
          noteTabSignIn(other, token("user-a"), addressOf("user-a"));
          holdGuestPlanForTabSignIn(local, other, token("user-a"), addressOf("user-a"));
          bindDeviceAccountOwner("user-a", local, other);
        }
        bindDeviceAccountOwner("user-a", local, session);
        expect([session.getItem(PRICE), session.getItem(REQUEST)]).toEqual(left);
      } finally { vi.useRealTimers(); }
    });

    it.each(["another account's link", "a link more than an hour old", "the guest's link after another account signed in"])("is not there for %s", async (which) => {
      const { local, session } = guestTab(false);
      const first = askForLink(local, session);
      if (which === "another account's link") expect((await openLink(local, "f".repeat(32), "user-b")).getItem(REQUEST)).toBeNull();
      if (which === "a link more than an hour old") local.setItem(PLAN_LINK_SIGN_IN_KEY, JSON.stringify({ ...JSON.parse(local.getItem(PLAN_LINK_SIGN_IN_KEY)!), expiresAt: Date.now() - 1 }));
      if (which === "the guest's link after another account signed in") bindDeviceAccountOwner("user-b", local, sweepableStorage());
      expect((await openLink(local, first, "user-a")).getItem(REQUEST)).toBeNull();
    });

    it.each([["a Plan made by hand", null], ["a generated Plan", ROUTE]])("is never there for another address that the tab of a failed link asks for, and still opens for the guest (%s)", async (_, route) => {
      const { local, session } = guestTab(false);
      if (!route) { local.removeItem(ROUTE); showTabPlan(local, session, {}); }
      const failed = await openLink(local, askForLink(local, session), null);
      if (route) { showTabPlan(local, failed, { [ROUTE]: "guest route" }); keepGuestPlanForSignIn(local, failed); }
      const other = askForLink(local, failed, "the failed link", addressOf("user-b"));
      expect(session.getItem(REQUEST)).toBe("guest request");
      const clone = (store: Store) => sweepableStorage(Object.fromEntries([...Array(store.length).keys()].map((index) => [store.key(index)!, store.getItem(store.key(index)!)!])));
      const [device, retyped] = [clone(local), clone(failed)];
      const opened = await openLink(local, other, "user-b");
      bindDeviceAccountOwner("user-b", local, failed);
      expect([opened, failed].map((tab) => tab.getItem(REQUEST))).toEqual([null, null]);
      expect([local.getItem(ROUTE), local.getItem(PLAN_LINK_SIGN_IN_KEY)]).toEqual([null, null]);
      // The same device, when the guest types their own address again.
      const own = await openLink(device, askForLink(device, retyped, "the failed link"), "user-a");
      expect([own.getItem(REQUEST), device.getItem(ROUTE)]).toEqual(["guest request", route && "guest route"]);
    });

    it.each([
      ["another address asks for a link there", "user-b", false, [null, null]],
      ["another address signs in there", "user-b", null, [null, null]],
      ["the guest asks for another link there", "user-a", false, ["guest request", "guest route, one stop less"]],
      ["another address asks after they made a Plan there", "user-b", true, [JSON.stringify({ draft: "their own request" }), "their own route"]],
    ] as const)("knows whose Plan the tab of a failed link shows, also when the guest changed it in their own tab since: %s", async (_, userId, made, [request, route]) => {
      const { local, session } = guestTab(false);
      const failed = await openLink(local, askForLink(local, session), null);
      markGuestTab(local, failed);
      showTabPlan(local, failed, { [ROUTE]: "guest route" });
      failed.setItem(REQUEST, JSON.stringify({ draft: { stops: [{ venueId: "the guest's pub" }] } }));
      local.setItem(ROUTE, "guest route, one stop less");
      showTabPlan(local, session, { [ROUTE]: "guest route, one stop less" }, true);
      if (made) {
        failed.setItem(REQUEST, JSON.stringify({ draft: "their own request" }));
        local.setItem(ROUTE, "their own route");
        showTabPlan(local, failed, { [ROUTE]: "their own route" }, true);
      }
      // `/tonight` loads as a new page, so the tab knows only what it stored.
      const tab = sweepableStorage(Object.fromEntries([...Array(failed.length).keys()].map((index) => [failed.key(index)!, failed.getItem(failed.key(index)!)!])));
      if (made) showTabPlan(local, tab, { [ROUTE]: "their own route" });
      keepGuestPlanForSignIn(local, tab);
      let opened = tab;
      if (made === null) {
        noteTabSignIn(tab, token(userId), addressOf(userId));
        holdGuestPlanForTabSignIn(local, tab, token(userId), addressOf(userId));
        bindDeviceAccountOwner(userId, local, tab);
      } else opened = await openLink(local, askForLink(local, tab, "the failed link", addressOf(userId)), userId);
      expect([opened.getItem(REQUEST), local.getItem(ROUTE)]).toEqual([request, route]);
    });

    it.each([["the guest's route", "guest route", 1], ["a route of its own", "their route", 0]])("is not B's when B's link opens over %s, even though that tab shows it and signs in", async (_, shown, cleared) => {
      const { local, session } = guestTab(false);
      askForLink(local, session);
      const tab = sweepableStorage({ [REQUEST]: "a draft of what the page shows" });
      markGuestTab(local, tab);
      showTabPlan(local, tab, { [ROUTE]: shown });
      const before = readStrangerArrivals();
      await openLink(local, "f".repeat(32), "user-b", tab);
      // The open form resets on this count.
      expect(readStrangerArrivals() - before).toBe(cleared);
    });

    it("goes behind the Plan of the tab that its link is pasted into, and both stay", async () => {
      const { local, session } = guestTab(false);
      const link = askForLink(local, session);
      const pasted = sweepableStorage({ [REQUEST]: "their other request" });
      markGuestTab(local, pasted);
      await openLink(local, link, "user-a", pasted);
      expect(pasted.getItem(REQUEST)).toBe("their other request");
      const behind = readOnboardingAlternative(pasted as unknown as Storage, "user-a");
      expect([behind?.other.session[REQUEST], behind?.other.local[ROUTE]]).toEqual(["guest request", "guest route"]);
    });

    /** The reset page finishes in a tab that the link opened. */
    async function resetIn(local: Store, email: string, userId: string, tab = sweepableStorage()) {
      await noteResetSignIn(local, tab, { access_token: token(userId), user: { email } });
      return tab;
    }

    it.each([true, false])("is there for the account whose password reset this tab asked for, in both tabs (new tab first: %s)", async (first) => {
      const { local, session } = guestTab(false);
      keepGuestPlanForSignIn(local, session);
      await noteResetAsked(local, session, "Guest@Example.test ");
      expect(JSON.stringify([local.getItem(PLAN_LINK_SIGN_IN_KEY), session.getItem("pubmax:tab-sign-in:v1")])).not.toMatch(/example/i);
      const opened = await resetIn(local, "guest@example.test", "user-a");
      for (const tab of first ? [opened, session] : [session, opened]) bindDeviceAccountOwner("user-a", local, tab);
      expect([opened.getItem(REQUEST), session.getItem(REQUEST), local.getItem(ROUTE)]).toEqual(["guest request", "guest request", "guest route"]);
      expect(local.getItem(PLAN_LINK_SIGN_IN_KEY)).toBeNull();
    });

    it.each([["link", "link"], ["link", "reset"], ["reset", "link"], ["reset", "reset"]])("is there when the guest asked for a sign-in link and a reset for one address (last asked: %s, opened: %s)", async (last, used) => {
      const { local, session } = guestTab(false);
      const email = "guest@example.test";
      const address = (await addressHash(email))!;
      if (last === "link") await noteResetAsked(local, session, email);
      const link = askForLink(local, session, "Lock it in", address);
      if (last === "reset") await noteResetAsked(local, session, email);
      const opened = used === "link" ? await openLink(local, link, "user-a", sweepableStorage(), address) : await resetIn(local, email, "user-a");
      for (const tab of [opened, session]) bindDeviceAccountOwner("user-a", local, tab);
      expect([opened.getItem(REQUEST), session.getItem(REQUEST), local.getItem(ROUTE)]).toEqual(["guest request", "guest request", "guest route"]);
    });

    it.each(["another account's reset", "a reset from before this request", "a reset that the tab of a failed link asks for"])("is not there for %s", async (which) => {
      const { local, session } = guestTab(false);
      keepGuestPlanForSignIn(local, session);
      let other = sweepableStorage();
      if (which === "a reset from before this request") await resetIn(local, "guest@example.test", "user-a");
      if (which === "a reset that the tab of a failed link asks for") {
        await noteResetAsked(local, await openLink(local, askForLink(local, session), null), "other@example.test");
      } else await noteResetAsked(local, session, "guest@example.test");
      if (which !== "a reset from before this request") other = await resetIn(local, "other@example.test", "user-b");
      for (const tab of [other, session]) bindDeviceAccountOwner(which === "a reset from before this request" ? "user-a" : "user-b", local, tab);
      expect([other.getItem(REQUEST), session.getItem(REQUEST), local.getItem(ROUTE)]).toEqual([null, null, null]);
    });
  });
});
