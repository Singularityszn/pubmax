import { describe, expect, it } from "vitest";

import {
  bindDeviceAccountOwner,
  DEVICE_ACCOUNT_OWNER_KEY,
  dropPlanOfDepartedGuest,
  markGuestTab,
  readStrangerArrivals,
  releaseDeviceAccountOwner,
  setAsideDeviceOwnerPlan,
} from "@/lib/deviceAccountIdentity";
import { noteLinkSignIn, noteTabAttempt, noteTabSignIn } from "@/lib/guestPlanProof";
import { guestPlanFromLink, holdGuestPlanForLink, holdGuestPlanForTabSignIn, keepGuestPlanForSignIn, planActionDefersHandleClaim, showTabPlan } from "@/lib/planSignIn";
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

  it("clears a stranger's Plan, and leaves their other unfinished work as it was", () => {
    const { local, session } = guestTab(false);
    const others = { "pubmax_pint_drop_draft:pub-1": "6.40", "pubmax:referral-follow-handle": "sam" };
    for (const [key, value] of Object.entries(others)) session.setItem(key, value);
    otherTabBinds(local, "user-b", true);
    bindDeviceAccountOwner("user-b", local, session);
    expect(session.getItem("pubmax:plan-draft:v2")).toBeNull();
    for (const [key, value] of Object.entries(others)) expect(session.getItem(key)).toBe(value);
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
});
